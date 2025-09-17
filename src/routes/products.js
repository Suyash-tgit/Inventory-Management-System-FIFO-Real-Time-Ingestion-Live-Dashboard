const express = require('express');
const { authenticateToken, requireAdmin } = require('../middleware/auth');
const { validate, validateQuery, schemas } = require('../middleware/validation');
const { query } = require('../config/database');
const logger = require('../utils/logger');

const router = express.Router();

// GET /api/products - Get all products with pagination
router.get('/', 
  authenticateToken,
  validateQuery(schemas.queryParams.pagination),
  async (req, res) => {
    try {
      const { page = 1, limit = 20 } = req.validatedQuery;
      const { search } = req.query;
      
      const offset = (page - 1) * limit;
      
      let baseQuery = `
        SELECT 
          p.*,
          COALESCE(SUM(ib.quantity_remaining), 0) as current_stock,
          COALESCE(COUNT(ib.id), 0) as batch_count
        FROM products p
        LEFT JOIN inventory_batches ib ON p.product_id = ib.product_id AND ib.quantity_remaining > 0
      `;
      
      const params = [limit, offset];
      
      if (search) {
        baseQuery += ` WHERE (p.product_id ILIKE $3 OR p.name ILIKE $3 OR p.description ILIKE $3)`;
        params.push(`%${search}%`);
      }
      
      baseQuery += `
        GROUP BY p.id, p.product_id, p.name, p.description, p.created_at, p.updated_at
        ORDER BY p.created_at DESC
        LIMIT $1 OFFSET $2
      `;
      
      logger.info(`Getting products - page: ${page}, limit: ${limit}, search: ${search || 'none'}`);
      
      const result = await query(baseQuery, params);
      
      // Get total count for pagination
      let countQuery = 'SELECT COUNT(*) as total FROM products p';
      let countParams = [];
      
      if (search) {
        countQuery += ` WHERE (p.product_id ILIKE $1 OR p.name ILIKE $1 OR p.description ILIKE $1)`;
        countParams.push(`%${search}%`);
      }
      
      const countResult = await query(countQuery, countParams);
      const totalProducts = parseInt(countResult.rows[0].total);
      
      res.json({
        success: true,
        message: 'Products retrieved successfully',
        data: {
          products: result.rows.map(product => ({
            id: product.id,
            product_id: product.product_id,
            name: product.name,
            description: product.description,
            current_stock: parseInt(product.current_stock),
            batch_count: parseInt(product.batch_count),
            created_at: product.created_at,
            updated_at: product.updated_at
          })),
          pagination: {
            page,
            limit,
            total: totalProducts,
            total_pages: Math.ceil(totalProducts / limit),
            has_more: offset + limit < totalProducts
          }
        }
      });
      
    } catch (error) {
      logger.error('Get products error:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to retrieve products'
      });
    }
  }
);

// GET /api/products/:productId - Get specific product details
router.get('/:productId', authenticateToken, async (req, res) => {
  try {
    const { productId } = req.params;
    
    logger.info(`Getting product details for: ${productId}`);
    
    const productResult = await query(`
      SELECT 
        p.*,
        COALESCE(SUM(ib.quantity_remaining), 0) as current_stock,
        COALESCE(SUM(ib.quantity_remaining * ib.unit_price), 0) as inventory_value,
        CASE 
          WHEN SUM(ib.quantity_remaining) > 0 
          THEN SUM(ib.quantity_remaining * ib.unit_price) / SUM(ib.quantity_remaining)
          ELSE 0 
        END as average_cost,
        COUNT(ib.id) as batch_count
      FROM products p
      LEFT JOIN inventory_batches ib ON p.product_id = ib.product_id AND ib.quantity_remaining > 0
      WHERE p.product_id = $1
      GROUP BY p.id, p.product_id, p.name, p.description, p.created_at, p.updated_at
    `, [productId]);
    
    if (productResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Product not found'
      });
    }
    
    const product = productResult.rows[0];
    
    // Get recent transactions for this product
    const transactionsResult = await query(`
      SELECT 
        'purchase' as transaction_type,
        ib.quantity_purchased as quantity,
        ib.unit_price,
        ib.quantity_purchased * ib.unit_price as total_amount,
        ib.purchase_timestamp as timestamp
      FROM inventory_batches ib
      WHERE ib.product_id = $1
      
      UNION ALL
      
      SELECT 
        'sale' as transaction_type,
        s.quantity_sold as quantity,
        s.average_unit_cost as unit_price,
        s.total_cost as total_amount,
        s.sale_timestamp as timestamp
      FROM sales s
      WHERE s.product_id = $1
      
      ORDER BY timestamp DESC
      LIMIT 10
    `, [productId]);
    
    res.json({
      success: true,
      message: 'Product details retrieved successfully',
      data: {
        product: {
          id: product.id,
          product_id: product.product_id,
          name: product.name,
          description: product.description,
          current_stock: parseInt(product.current_stock),
          inventory_value: parseFloat(product.inventory_value),
          average_cost: parseFloat(product.average_cost),
          batch_count: parseInt(product.batch_count),
          created_at: product.created_at,
          updated_at: product.updated_at
        },
        recent_transactions: transactionsResult.rows.map(tx => ({
          transaction_type: tx.transaction_type,
          quantity: parseInt(tx.quantity),
          unit_price: parseFloat(tx.unit_price),
          total_amount: parseFloat(tx.total_amount),
          timestamp: tx.timestamp
        }))
      }
    });
    
  } catch (error) {
    logger.error('Get product details error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to retrieve product details'
    });
  }
});

// POST /api/products - Create new product (admin only)
router.post('/', 
  authenticateToken,
  requireAdmin,
  validate(schemas.product),
  async (req, res) => {
    try {
      const { product_id, name, description = '' } = req.validatedData;
      
      logger.info(`Creating new product: ${product_id} by admin: ${req.user.username}`);
      
      // Check if product already exists
      const existingProduct = await query(
        'SELECT product_id FROM products WHERE product_id = $1',
        [product_id]
      );
      
      if (existingProduct.rows.length > 0) {
        return res.status(409).json({
          success: false,
          message: 'Product ID already exists'
        });
      }
      
      // Create product
      const result = await query(
        'INSERT INTO products (product_id, name, description) VALUES ($1, $2, $3) RETURNING *',
        [product_id, name, description]
      );
      
      const newProduct = result.rows[0];
      
      logger.info(`Product created successfully: ${product_id}`);
      
      res.status(201).json({
        success: true,
        message: 'Product created successfully',
        data: {
          product: {
            id: newProduct.id,
            product_id: newProduct.product_id,
            name: newProduct.name,
            description: newProduct.description,
            created_at: newProduct.created_at,
            updated_at: newProduct.updated_at
          }
        }
      });
      
    } catch (error) {
      logger.error('Create product error:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to create product'
      });
    }
  }
);

// PUT /api/products/:productId - Update product (admin only)
router.put('/:productId',
  authenticateToken,
  requireAdmin,
  async (req, res) => {
    try {
      const { productId } = req.params;
      const { name, description } = req.body;
      
      // Validate input
      if (!name || name.trim().length === 0) {
        return res.status(400).json({
          success: false,
          message: 'Product name is required'
        });
      }
      
      logger.info(`Updating product: ${productId} by admin: ${req.user.username}`);
      
      // Check if product exists
      const existingProduct = await query(
        'SELECT * FROM products WHERE product_id = $1',
        [productId]
      );
      
      if (existingProduct.rows.length === 0) {
        return res.status(404).json({
          success: false,
          message: 'Product not found'
        });
      }
      
      // Update product
      const result = await query(
        'UPDATE products SET name = $1, description = $2, updated_at = CURRENT_TIMESTAMP WHERE product_id = $3 RETURNING *',
        [name.trim(), description || '', productId]
      );
      
      const updatedProduct = result.rows[0];
      
      logger.info(`Product updated successfully: ${productId}`);
      
      res.json({
        success: true,
        message: 'Product updated successfully',
        data: {
          product: {
            id: updatedProduct.id,
            product_id: updatedProduct.product_id,
            name: updatedProduct.name,
            description: updatedProduct.description,
            created_at: updatedProduct.created_at,
            updated_at: updatedProduct.updated_at
          }
        }
      });
      
    } catch (error) {
      logger.error('Update product error:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to update product'
      });
    }
  }
);

// DELETE /api/products/:productId - Delete product (admin only)
router.delete('/:productId', 
  authenticateToken, 
  requireAdmin, 
  async (req, res) => {
    try {
      const { productId } = req.params;
      const { force = false } = req.query;
      
      logger.info(`Attempting to delete product: ${productId} by admin: ${req.user.username}`);
      
      // Check if product exists
      const existingProduct = await query(
        'SELECT * FROM products WHERE product_id = $1',
        [productId]
      );
      
      if (existingProduct.rows.length === 0) {
        return res.status(404).json({
          success: false,
          message: 'Product not found'
        });
      }
      
      // Check if product has inventory or transactions
      const inventoryCheck = await query(
        'SELECT COUNT(*) as count FROM inventory_batches WHERE product_id = $1',
        [productId]
      );
      
      const salesCheck = await query(
        'SELECT COUNT(*) as count FROM sales WHERE product_id = $1',
        [productId]
      );
      
      const hasInventory = parseInt(inventoryCheck.rows[0].count) > 0;
      const hasSales = parseInt(salesCheck.rows[0].count) > 0;
      
      if ((hasInventory || hasSales) && !force) {
        return res.status(400).json({
          success: false,
          message: 'Cannot delete product with existing inventory or sales history. Use force=true to override.',
          data: {
            has_inventory: hasInventory,
            has_sales: hasSales,
            inventory_batches: parseInt(inventoryCheck.rows[0].count),
            sales_records: parseInt(salesCheck.rows[0].count)
          }
        });
      }
      
      // Delete product (cascading delete will remove related records)
      await query('DELETE FROM products WHERE product_id = $1', [productId]);
      
      logger.info(`Product deleted successfully: ${productId}`);
      
      res.json({
        success: true,
        message: 'Product deleted successfully',
        data: {
          deleted_product_id: productId,
          force_delete: force
        }
      });
      
    } catch (error) {
      logger.error('Delete product error:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to delete product'
      });
    }
  }
);

// GET /api/products/:productId/batches - Get inventory batches for a product
router.get('/:productId/batches', authenticateToken, async (req, res) => {
  try {
    const { productId } = req.params;
    const { include_empty = false } = req.query;
    
    logger.info(`Getting inventory batches for product: ${productId}`);
    
    let whereClause = 'WHERE ib.product_id = $1';
    if (!include_empty || include_empty === 'false') {
      whereClause += ' AND ib.quantity_remaining > 0';
    }
    
    const result = await query(`
      SELECT 
        ib.*,
        p.name as product_name,
        (ib.quantity_remaining * ib.unit_price) as batch_value,
        DATE_PART('day', CURRENT_TIMESTAMP - ib.purchase_timestamp) as days_in_inventory
      FROM inventory_batches ib
      JOIN products p ON ib.product_id = p.product_id
      ${whereClause}
      ORDER BY ib.purchase_timestamp ASC, ib.id ASC
    `, [productId]);
    
    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'No inventory batches found for this product'
      });
    }
    
    const batches = result.rows.map(batch => ({
      batch_id: batch.id,
      product_id: batch.product_id,
      product_name: batch.product_name,
      quantity_purchased: batch.quantity_purchased,
      quantity_remaining: batch.quantity_remaining,
      unit_price: parseFloat(batch.unit_price),
      batch_value: parseFloat(batch.batch_value),
      purchase_timestamp: batch.purchase_timestamp,
      days_in_inventory: parseInt(batch.days_in_inventory),
      created_at: batch.created_at
    }));
    
    const summary = {
      total_batches: batches.length,
      total_quantity: batches.reduce((sum, batch) => sum + batch.quantity_remaining, 0),
      total_value: batches.reduce((sum, batch) => sum + batch.batch_value, 0),
      average_age_days: batches.length > 0 ? Math.round(batches.reduce((sum, batch) => sum + batch.days_in_inventory, 0) / batches.length) : 0
    };
    
    res.json({
      success: true,
      message: 'Inventory batches retrieved successfully',
      data: {
        product_id: productId,
        summary,
        batches
      }
    });
    
  } catch (error) {
    logger.error('Get product batches error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to retrieve inventory batches'
    });
  }
});

// GET /api/products/:productId/sales - Get sales history for a product
router.get('/:productId/sales',
  authenticateToken,
  validateQuery(schemas.queryParams.pagination),
  async (req, res) => {
    try {
      const { productId } = req.params;
      const { page = 1, limit = 20 } = req.validatedQuery;
      
      const offset = (page - 1) * limit;
      
      logger.info(`Getting sales history for product: ${productId}`);
      
      const result = await query(`
        SELECT 
          s.*,
          p.name as product_name
        FROM sales s
        JOIN products p ON s.product_id = p.product_id
        WHERE s.product_id = $1
        ORDER BY s.sale_timestamp DESC
        LIMIT $2 OFFSET $3
      `, [productId, limit, offset]);
      
      // Get total count
      const countResult = await query(
        'SELECT COUNT(*) as total FROM sales WHERE product_id = $1',
        [productId]
      );
      const totalSales = parseInt(countResult.rows[0].total);
      
      const sales = result.rows.map(sale => ({
        sale_id: sale.id,
        product_id: sale.product_id,
        product_name: sale.product_name,
        quantity_sold: sale.quantity_sold,
        total_cost: parseFloat(sale.total_cost),
        average_unit_cost: parseFloat(sale.average_unit_cost),
        sale_timestamp: sale.sale_timestamp,
        created_at: sale.created_at
      }));
      
      res.json({
        success: true,
        message: 'Sales history retrieved successfully',
        data: {
          product_id: productId,
          sales,
          pagination: {
            page,
            limit,
            total: totalSales,
            total_pages: Math.ceil(totalSales / limit),
            has_more: offset + limit < totalSales
          }
        }
      });
      
    } catch (error) {
      logger.error('Get product sales error:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to retrieve sales history'
      });
    }
  }
);

module.exports = router;