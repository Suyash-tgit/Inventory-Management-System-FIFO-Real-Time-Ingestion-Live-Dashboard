const { query, getClient } = require('../config/database');
const logger = require('../utils/logger');

class FIFOService {
  // Process purchase event - add new inventory batch
  async processPurchase(productId, quantity, unitPrice, timestamp) {
    try {
      logger.info(`Processing purchase: ${productId}, qty: ${quantity}, price: ${unitPrice}`);
      
      // Ensure product exists
      await this.ensureProductExists(productId);
      
      // Insert new inventory batch
      const result = await query(`
        INSERT INTO inventory_batches (
          product_id, quantity_purchased, quantity_remaining, 
          unit_price, purchase_timestamp
        ) VALUES ($1, $2, $3, $4, $5)
        RETURNING *
      `, [productId, quantity, quantity, unitPrice, timestamp]);
      
      const batch = result.rows[0];
      logger.info(`Purchase processed: Batch ID ${batch.id} created`);
      
      return {
        success: true,
        batch: batch,
        message: `Purchase processed: ${quantity} units at $${unitPrice} each`
      };
    } catch (error) {
      logger.error('Error processing purchase:', error);
      throw error;
    }
  }

  // Process sale event - consume inventory using FIFO method
  async processSale(productId, quantityToSell, timestamp) {
    const client = await getClient();
    
    try {
      await client.query('BEGIN');
      logger.info(`Processing sale: ${productId}, qty: ${quantityToSell}`);
      
      // Ensure product exists
      await this.ensureProductExists(productId, client);
      
      // Check total available inventory
      const totalInventory = await this.getTotalInventory(productId, client);
      if (totalInventory < quantityToSell) {
        throw new Error(`Insufficient inventory. Available: ${totalInventory}, Requested: ${quantityToSell}`);
      }
      
      // Get oldest batches first (FIFO)
      const batchesResult = await client.query(`
        SELECT * FROM inventory_batches 
        WHERE product_id = $1 AND quantity_remaining > 0
        ORDER BY purchase_timestamp ASC, id ASC
        FOR UPDATE
      `, [productId]);
      
      const batches = batchesResult.rows;
      let remainingToSell = quantityToSell;
      let totalCost = 0;
      const saleBatchDetails = [];
      
      // Process each batch in FIFO order
      for (const batch of batches) {
        if (remainingToSell <= 0) break;
        
        const quantityToTakeFromBatch = Math.min(remainingToSell, batch.quantity_remaining);
        const costFromBatch = quantityToTakeFromBatch * parseFloat(batch.unit_price);
        
        // Update batch quantity
        await client.query(`
          UPDATE inventory_batches 
          SET quantity_remaining = quantity_remaining - $1
          WHERE id = $2
        `, [quantityToTakeFromBatch, batch.id]);
        
        // Track sale batch detail
        saleBatchDetails.push({
          batch_id: batch.id,
          quantity_used: quantityToTakeFromBatch,
          unit_price: parseFloat(batch.unit_price),
          total_cost: costFromBatch
        });
        
        totalCost += costFromBatch;
        remainingToSell -= quantityToTakeFromBatch;
        
        logger.debug(`Used ${quantityToTakeFromBatch} from batch ${batch.id} at $${batch.unit_price}`);
      }
      
      const averageUnitCost = totalCost / quantityToSell;
      
      // Insert sale record
      const saleResult = await client.query(`
        INSERT INTO sales (
          product_id, quantity_sold, total_cost, 
          average_unit_cost, sale_timestamp
        ) VALUES ($1, $2, $3, $4, $5)
        RETURNING *
      `, [productId, quantityToSell, totalCost, averageUnitCost, timestamp]);
      
      const sale = saleResult.rows[0];
      
      // Insert sale batch details
      for (const detail of saleBatchDetails) {
        await client.query(`
          INSERT INTO sale_batch_details (
            sale_id, batch_id, quantity_used, unit_price, total_cost
          ) VALUES ($1, $2, $3, $4, $5)
        `, [sale.id, detail.batch_id, detail.quantity_used, detail.unit_price, detail.total_cost]);
      }
      
      await client.query('COMMIT');
      
      logger.info(`Sale processed: ${quantityToSell} units sold for $${totalCost.toFixed(2)}`);
      
      return {
        success: true,
        sale: {
          ...sale,
          batch_details: saleBatchDetails
        },
        message: `Sale processed: ${quantityToSell} units sold for $${totalCost.toFixed(2)} (avg $${averageUnitCost.toFixed(2)}/unit)`
      };
      
    } catch (error) {
      await client.query('ROLLBACK');
      logger.error('Error processing sale:', error);
      throw error;
    } finally {
      client.release();
    }
  }

  // Get current inventory summary for all products
  async getInventorySummary() {
    try {
      const result = await query(`
        SELECT 
          p.product_id,
          p.name as product_name,
          COALESCE(SUM(ib.quantity_remaining), 0) as current_quantity,
          COALESCE(SUM(ib.quantity_remaining * ib.unit_price), 0) as total_inventory_value,
          CASE 
            WHEN SUM(ib.quantity_remaining) > 0 
            THEN SUM(ib.quantity_remaining * ib.unit_price) / SUM(ib.quantity_remaining)
            ELSE 0 
          END as average_unit_cost
        FROM products p
        LEFT JOIN inventory_batches ib ON p.product_id = ib.product_id 
          AND ib.quantity_remaining > 0
        GROUP BY p.product_id, p.name
        ORDER BY p.product_id
      `);
      
      return result.rows.map(row => ({
        product_id: row.product_id,
        product_name: row.product_name,
        current_quantity: parseInt(row.current_quantity),
        total_inventory_value: parseFloat(row.total_inventory_value),
        average_unit_cost: parseFloat(row.average_unit_cost)
      }));
    } catch (error) {
      logger.error('Error getting inventory summary:', error);
      throw error;
    }
  }

  // Get detailed inventory for a specific product
  async getProductInventoryDetails(productId) {
    try {
      const result = await query(`
        SELECT 
          ib.*,
          p.name as product_name
        FROM inventory_batches ib
        JOIN products p ON ib.product_id = p.product_id
        WHERE ib.product_id = $1 AND ib.quantity_remaining > 0
        ORDER BY ib.purchase_timestamp ASC, ib.id ASC
      `, [productId]);
      
      return result.rows;
    } catch (error) {
      logger.error('Error getting product inventory details:', error);
      throw error;
    }
  }

  // Get transaction history (purchases and sales)
  async getTransactionHistory(limit = 50, offset = 0, productId = null) {
    try {
      let baseQuery = `
        SELECT 
          'purchase' as transaction_type,
          ib.product_id,
          p.name as product_name,
          ib.quantity_purchased as quantity,
          ib.unit_price,
          ib.quantity_purchased * ib.unit_price as total_amount,
          ib.purchase_timestamp as timestamp,
          ib.id as reference_id
        FROM inventory_batches ib
        JOIN products p ON ib.product_id = p.product_id
        ${productId ? 'WHERE ib.product_id = $3' : ''}
        
        UNION ALL
        
        SELECT 
          'sale' as transaction_type,
          s.product_id,
          p.name as product_name,
          s.quantity_sold as quantity,
          s.average_unit_cost as unit_price,
          s.total_cost as total_amount,
          s.sale_timestamp as timestamp,
          s.id as reference_id
        FROM sales s
        JOIN products p ON s.product_id = p.product_id
        ${productId ? 'WHERE s.product_id = $3' : ''}
        
        ORDER BY timestamp DESC
        LIMIT $1 OFFSET $2
      `;
      
      const params = productId 
        ? [limit, offset, productId]
        : [limit, offset];
      
      const result = await query(baseQuery, params);
      
      return result.rows.map(row => ({
        ...row,
        quantity: parseInt(row.quantity),
        unit_price: parseFloat(row.unit_price),
        total_amount: parseFloat(row.total_amount)
      }));
    } catch (error) {
      logger.error('Error getting transaction history:', error);
      throw error;
    }
  }

  // Get sales details with batch breakdown
  async getSaleDetails(saleId) {
    try {
      const saleResult = await query(`
        SELECT s.*, p.name as product_name
        FROM sales s
        JOIN products p ON s.product_id = p.product_id
        WHERE s.id = $1
      `, [saleId]);
      
      if (saleResult.rows.length === 0) {
        throw new Error('Sale not found');
      }
      
      const sale = saleResult.rows[0];
      
      // Get batch details for this sale
      const batchDetailsResult = await query(`
        SELECT 
          sbd.*,
          ib.purchase_timestamp
        FROM sale_batch_details sbd
        JOIN inventory_batches ib ON sbd.batch_id = ib.id
        WHERE sbd.sale_id = $1
        ORDER BY ib.purchase_timestamp ASC
      `, [saleId]);
      
      return {
        ...sale,
        batch_details: batchDetailsResult.rows
      };
    } catch (error) {
      logger.error('Error getting sale details:', error);
      throw error;
    }
  }

  // Helper method to ensure product exists
  async ensureProductExists(productId, client = null) {
    const dbClient = client || { query };
    
    const result = await dbClient.query(
      'SELECT product_id FROM products WHERE product_id = $1',
      [productId]
    );
    
    if (result.rows.length === 0) {
      // Create product with basic info if it doesn't exist
      await dbClient.query(
        'INSERT INTO products (product_id, name) VALUES ($1, $2)',
        [productId, `Product ${productId}`]
      );
      logger.info(`Created new product: ${productId}`);
    }
  }

  // Helper method to get total available inventory for a product
  async getTotalInventory(productId, client = null) {
    const dbClient = client || { query };
    
    const result = await dbClient.query(
      'SELECT COALESCE(SUM(quantity_remaining), 0) as total FROM inventory_batches WHERE product_id = $1',
      [productId]
    );
    
    return parseInt(result.rows[0].total);
  }

  // Get inventory aging report
  async getInventoryAging() {
    try {
      const result = await query(`
        SELECT 
          ib.product_id,
          p.name as product_name,
          ib.quantity_remaining,
          ib.unit_price,
          ib.quantity_remaining * ib.unit_price as batch_value,
          ib.purchase_timestamp,
          DATE_PART('day', CURRENT_TIMESTAMP - ib.purchase_timestamp) as days_in_inventory
        FROM inventory_batches ib
        JOIN products p ON ib.product_id = p.product_id
        WHERE ib.quantity_remaining > 0
        ORDER BY ib.purchase_timestamp ASC
      `);
      
      return result.rows.map(row => ({
        ...row,
        quantity_remaining: parseInt(row.quantity_remaining),
        unit_price: parseFloat(row.unit_price),
        batch_value: parseFloat(row.batch_value),
        days_in_inventory: parseInt(row.days_in_inventory)
      }));
    } catch (error) {
      logger.error('Error getting inventory aging:', error);
      throw error;
    }
  }

  // Get profit analysis
  async getProfitAnalysis(startDate = null, endDate = null) {
    try {
      let dateFilter = '';
      const params = [];
      
      if (startDate && endDate) {
        dateFilter = 'WHERE s.sale_timestamp BETWEEN $1 AND $2';
        params.push(startDate, endDate);
      }
      
      const result = await query(`
        SELECT 
          s.product_id,
          p.name as product_name,
          SUM(s.quantity_sold) as total_quantity_sold,
          SUM(s.total_cost) as total_cost,
          -- For profit calculation, we'd need selling price which isn't in current schema
          -- This is COGS (Cost of Goods Sold)
          AVG(s.average_unit_cost) as average_unit_cost
        FROM sales s
        JOIN products p ON s.product_id = p.product_id
        ${dateFilter}
        GROUP BY s.product_id, p.name
        ORDER BY total_quantity_sold DESC
      `, params);
      
      return result.rows.map(row => ({
        ...row,
        total_quantity_sold: parseInt(row.total_quantity_sold),
        total_cost: parseFloat(row.total_cost),
        average_unit_cost: parseFloat(row.average_unit_cost)
      }));
    } catch (error) {
      logger.error('Error getting profit analysis:', error);
      throw error;
    }
  }
}

module.exports = new FIFOService();