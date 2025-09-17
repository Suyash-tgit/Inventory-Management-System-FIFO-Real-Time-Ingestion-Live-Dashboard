const express = require('express');
const { authenticateToken } = require('../middleware/auth');
const { validate, validateQuery, schemas } = require('../middleware/validation');
const fifoService = require('../services/fifoService');
const InventoryEventProducer = require('../kafka/producer');
const logger = require('../utils/logger');

const router = express.Router();
const eventProducer = new InventoryEventProducer();

// GET /api/inventory/summary - Get inventory summary for all products
router.get('/summary', authenticateToken, async (req, res) => {
  try {
    logger.info(`Getting inventory summary for user: ${req.user.username}`);
    
    const summary = await fifoService.getInventorySummary();
    
    res.json({
      success: true,
      message: 'Inventory summary retrieved successfully',
      data: {
        products: summary,
        total_products: summary.length,
        total_inventory_value: summary.reduce((total, product) => total + product.total_inventory_value, 0)
      }
    });
    
  } catch (error) {
    logger.error('Get inventory summary error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to retrieve inventory summary'
    });
  }
});

// GET /api/inventory/product/:productId - Get detailed inventory for a specific product
router.get('/product/:productId', authenticateToken, async (req, res) => {
  try {
    const { productId } = req.params;
    
    logger.info(`Getting inventory details for product: ${productId}`);
    
    const details = await fifoService.getProductInventoryDetails(productId);
    
    if (details.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Product not found or no inventory available'
      });
    }
    
    // Calculate totals
    const totalQuantity = details.reduce((sum, batch) => sum + batch.quantity_remaining, 0);
    const totalValue = details.reduce((sum, batch) => sum + (batch.quantity_remaining * batch.unit_price), 0);
    const averageCost = totalQuantity > 0 ? totalValue / totalQuantity : 0;
    
    res.json({
      success: true,
      message: 'Product inventory details retrieved successfully',
      data: {
        product_id: productId,
        product_name: details[0].product_name,
        total_quantity: totalQuantity,
        total_value: parseFloat(totalValue.toFixed(2)),
        average_cost: parseFloat(averageCost.toFixed(2)),
        batches: details.map(batch => ({
          batch_id: batch.id,
          quantity_purchased: batch.quantity_purchased,
          quantity_remaining: batch.quantity_remaining,
          unit_price: parseFloat(batch.unit_price),
          batch_value: parseFloat((batch.quantity_remaining * batch.unit_price).toFixed(2)),
          purchase_timestamp: batch.purchase_timestamp,
          days_in_inventory: Math.floor((new Date() - new Date(batch.purchase_timestamp)) / (1000 * 60 * 60 * 24))
        }))
      }
    });
    
  } catch (error) {
    logger.error('Get product inventory error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to retrieve product inventory details'
    });
  }
});

// GET /api/inventory/transactions - Get transaction history
router.get('/transactions', 
  authenticateToken,
  validateQuery(schemas.queryParams.pagination),
  async (req, res) => {
    try {
      const { page = 1, limit = 20 } = req.validatedQuery;
      const { product_id } = req.query;
      
      const offset = (page - 1) * limit;
      
      logger.info(`Getting transaction history - page: ${page}, limit: ${limit}, product_id: ${product_id || 'all'}`);
      
      const transactions = await fifoService.getTransactionHistory(limit, offset, product_id);
      
      res.json({
        success: true,
        message: 'Transaction history retrieved successfully',
        data: {
          transactions,
          pagination: {
            page,
            limit,
            has_more: transactions.length === limit
          }
        }
      });
      
    } catch (error) {
      logger.error('Get transaction history error:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to retrieve transaction history'
      });
    }
  }
);

// GET /api/inventory/aging - Get inventory aging report
router.get('/aging', authenticateToken, async (req, res) => {
  try {
    logger.info(`Getting inventory aging report for user: ${req.user.username}`);
    
    const agingReport = await fifoService.getInventoryAging();
    
    // Categorize by age
    const categorized = {
      fresh: [], // 0-30 days
      medium: [], // 31-90 days
      old: [], // 91-180 days
      very_old: [] // 180+ days
    };
    
    agingReport.forEach(batch => {
      const days = batch.days_in_inventory;
      if (days <= 30) categorized.fresh.push(batch);
      else if (days <= 90) categorized.medium.push(batch);
      else if (days <= 180) categorized.old.push(batch);
      else categorized.very_old.push(batch);
    });
    
    res.json({
      success: true,
      message: 'Inventory aging report retrieved successfully',
      data: {
        summary: {
          total_batches: agingReport.length,
          fresh_batches: categorized.fresh.length,
          medium_batches: categorized.medium.length,
          old_batches: categorized.old.length,
          very_old_batches: categorized.very_old.length,
          total_value: agingReport.reduce((sum, batch) => sum + batch.batch_value, 0)
        },
        categorized,
        all_batches: agingReport
      }
    });
    
  } catch (error) {
    logger.error('Get inventory aging error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to retrieve inventory aging report'
    });
  }
});

// GET /api/inventory/sales/:saleId - Get detailed sale information
router.get('/sales/:saleId', authenticateToken, async (req, res) => {
  try {
    const { saleId } = req.params;
    
    logger.info(`Getting sale details for sale ID: ${saleId}`);
    
    const saleDetails = await fifoService.getSaleDetails(saleId);
    
    res.json({
      success: true,
      message: 'Sale details retrieved successfully',
      data: {
        sale: {
          id: saleDetails.id,
          product_id: saleDetails.product_id,
          product_name: saleDetails.product_name,
          quantity_sold: saleDetails.quantity_sold,
          total_cost: parseFloat(saleDetails.total_cost),
          average_unit_cost: parseFloat(saleDetails.average_unit_cost),
          sale_timestamp: saleDetails.sale_timestamp,
          batch_breakdown: saleDetails.batch_details.map(detail => ({
            batch_id: detail.batch_id,
            quantity_used: detail.quantity_used,
            unit_price: parseFloat(detail.unit_price),
            total_cost: parseFloat(detail.total_cost),
            purchase_timestamp: detail.purchase_timestamp
          }))
        }
      }
    });
    
  } catch (error) {
    if (error.message === 'Sale not found') {
      return res.status(404).json({
        success: false,
        message: 'Sale not found'
      });
    }
    
    logger.error('Get sale details error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to retrieve sale details'
    });
  }
});

// POST /api/inventory/events - Manually send inventory events to Kafka
router.post('/events', 
  authenticateToken,
  validate(schemas.inventoryEvent),
  async (req, res) => {
    try {
      const eventData = req.validatedData;
      
      logger.info(`Manual event creation by user ${req.user.username}:, eventData`);
      
      let result;
      if (eventData.event_type === 'purchase') {
        result = await eventProducer.sendPurchaseEvent(
          eventData.product_id,
          eventData.quantity,
          eventData.unit_price,
          new Date(eventData.timestamp)
        );
      } else {
        result = await eventProducer.sendSaleEvent(
          eventData.product_id,
          eventData.quantity,
          new Date(eventData.timestamp)
        );
      }
      
      res.json({
        success: true,
        message: `${eventData.event_type} event sent to Kafka successfully`,
        data: result
      });
      
    } catch (error) {
      logger.error('Send manual event error:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to send event to Kafka'
      });
    }
  }
);

// POST /api/inventory/events/batch - Send multiple events to Kafka
router.post('/events/batch', authenticateToken, async (req, res) => {
  try {
    const { events } = req.body;
    
    if (!Array.isArray(events) || events.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Events array is required and must not be empty'
      });
    }
    
    if (events.length > 50) {
      return res.status(400).json({
        success: false,
        message: 'Maximum 50 events allowed per batch'
      });
    }
    
    // Validate each event
    for (let i = 0; i < events.length; i++) {
      const { error } = schemas.inventoryEvent.validate(events[i]);
      if (error) {
        return res.status(400).json({
          success: false,
          message: `Invalid event at index ${i}: ${error.details[0].message}`
        });
      }
    }
    
    logger.info(`Batch event creation by user ${req.user.username}: ${events.length} events`);
    
    const results = await eventProducer.sendBatchEvents(events);
    
    res.json({
      success: true,
      message: `${events.length} events sent to Kafka successfully`,
      data: {
        events_sent: events.length,
        results
      }
    });
    
  } catch (error) {
    logger.error('Send batch events error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to send batch events to Kafka'
    });
  }
});

// GET /api/inventory/profit-analysis - Get profit/cost analysis
router.get('/profit-analysis',
  authenticateToken,
  validateQuery(schemas.queryParams.dateRange),
  async (req, res) => {
    try {
      const { start_date, end_date } = req.validatedQuery;
      
      logger.info(`Getting profit analysis - start: ${start_date || 'all'}, end: ${end_date || 'all'}`);
      
      const analysis = await fifoService.getProfitAnalysis(start_date, end_date);
      
      res.json({
        success: true,
        message: 'Profit analysis retrieved successfully',
        data: {
          period: {
            start_date: start_date || null,
            end_date: end_date || null
          },
          analysis,
          summary: {
            total_products: analysis.length,
            total_quantity_sold: analysis.reduce((sum, item) => sum + item.total_quantity_sold, 0),
            total_cost_of_goods_sold: analysis.reduce((sum, item) => sum + item.total_cost, 0)
          }
        }
      });
      
    } catch (error) {
      logger.error('Get profit analysis error:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to retrieve profit analysis'
      });
    }
  }
);

// POST /api/inventory/simulate - Generate sample events for testing
router.post('/simulate', authenticateToken, async (req, res) => {
  try {
    const { count = 10, product_ids = ['PRD001', 'PRD002', 'PRD003'] } = req.body;
    
    if (req.user.role !== 'admin') {
      return res.status(403).json({
        success: false,
        message: 'Administrator access required for simulation'
      });
    }
    
    logger.info(`Generating ${count} sample events for user: ${req.user.username}`);
    
    const events = [];
    const eventTypes = ['purchase', 'sale'];
    
    for (let i = 0; i < count; i++) {
      const eventType = eventTypes[Math.floor(Math.random() * eventTypes.length)];
      const productId = product_ids[Math.floor(Math.random() * product_ids.length)];
      const quantity = Math.floor(Math.random() * 50) + 1;
      
      const event = {
        product_id: productId,
        event_type: eventType,
        quantity: quantity,
        timestamp: new Date(Date.now() - Math.random() * 24 * 60 * 60 * 1000) // Random time in last 24 hours
      };
      
      if (eventType === 'purchase') {
        event.unit_price = parseFloat((Math.random() * 50 + 10).toFixed(2)); // Random price between $10-60
      }
      
      events.push(event);
    }
    
    const results = await eventProducer.sendBatchEvents(events);
    
    res.json({
      success: true,
      message: `Generated and sent ${count} sample events`,
      data: {
        events_generated: count,
        events,
        results
      }
    });
    
  } catch (error) {
    logger.error('Simulation error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to generate sample events'
    });
  }
});

module.exports = router;