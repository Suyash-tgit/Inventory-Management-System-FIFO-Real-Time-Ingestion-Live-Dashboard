require('dotenv').config();
const { sendMessage, TOPICS, initProducer } = require('../config/kafka');
const logger = require('../utils/logger');

class InventoryEventProducer {
  constructor() {
    this.initialized = false;
  }

  async initialize() {
    if (!this.initialized) {
      const success = await initProducer();
      if (success) {
        this.initialized = true;
        logger.info('Kafka producer initialized successfully');
      } else {
        throw new Error('Failed to initialize Kafka producer');
      }
    }
  }

  async sendPurchaseEvent(productId, quantity, unitPrice, timestamp = new Date()) {
    try {
      await this.initialize();
      
      const purchaseEvent = {
        product_id: productId,
        event_type: 'purchase',
        quantity: quantity,
        unit_price: unitPrice,
        timestamp: timestamp.toISOString()
      };

      logger.info('Sending purchase event:', purchaseEvent);
      const result = await sendMessage(TOPICS.INVENTORY_EVENTS, purchaseEvent);
      
      return {
        success: true,
        message: 'Purchase event sent successfully',
        event: purchaseEvent,
        kafka_result: result
      };
    } catch (error) {
      logger.error('Failed to send purchase event:', error);
      throw error;
    }
  }

  async sendSaleEvent(productId, quantity, timestamp = new Date()) {
    try {
      await this.initialize();
      
      const saleEvent = {
        product_id: productId,
        event_type: 'sale',
        quantity: quantity,
        timestamp: timestamp.toISOString()
      };

      logger.info('Sending sale event:', saleEvent);
      const result = await sendMessage(TOPICS.INVENTORY_EVENTS, saleEvent);
      
      return {
        success: true,
        message: 'Sale event sent successfully',
        event: saleEvent,
        kafka_result: result
      };
    } catch (error) {
      logger.error('Failed to send sale event:', error);
      throw error;
    }
  }

  async sendBatchEvents(events) {
    try {
      await this.initialize();
      
      const results = [];
      for (const event of events) {
        let result;
        if (event.event_type === 'purchase') {
          result = await this.sendPurchaseEvent(
            event.product_id,
            event.quantity,
            event.unit_price,
            event.timestamp ? new Date(event.timestamp) : new Date()
          );
        } else if (event.event_type === 'sale') {
          result = await this.sendSaleEvent(
            event.product_id,
            event.quantity,
            event.timestamp ? new Date(event.timestamp) : new Date()
          );
        }
        results.push(result);
        
        // Small delay between events to avoid overwhelming the system
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      
      return results;
    } catch (error) {
      logger.error('Failed to send batch events:', error);
      throw error;
    }
  }
}

// Demo function to generate sample events
async function generateSampleEvents() {
  const producer = new InventoryEventProducer();
  
  try {
    logger.info('Starting sample event generation...');
    
    // Sample events for demonstration
    const sampleEvents = [
      // Initial purchases for different products
      { product_id: 'PRD001', event_type: 'purchase', quantity: 100, unit_price: 10.50 },
      { product_id: 'PRD002', event_type: 'purchase', quantity: 50, unit_price: 25.00 },
      { product_id: 'PRD003', event_type: 'purchase', quantity: 75, unit_price: 15.75 },
      
      // Some sales
      { product_id: 'PRD001', event_type: 'sale', quantity: 20 },
      { product_id: 'PRD002', event_type: 'sale', quantity: 15 },
      
      // Additional purchases (different prices for FIFO testing)
      { product_id: 'PRD001', event_type: 'purchase', quantity: 80, unit_price: 11.00 },
      { product_id: 'PRD002', event_type: 'purchase', quantity: 40, unit_price: 26.50 },
      
      // More sales to test FIFO logic
      { product_id: 'PRD001', event_type: 'sale', quantity: 90 }, // Should consume from first batch and part of second
      { product_id: 'PRD003', event_type: 'sale', quantity: 30 },
      { product_id: 'PRD002', event_type: 'sale', quantity: 60 }, // Should consume from both batches
    ];
    
    // Add timestamps with delays between events
    const eventsWithTimestamps = sampleEvents.map((event, index) => ({
      ...event,
      timestamp: new Date(Date.now() - (sampleEvents.length - index) * 60000) // Events spaced 1 minute apart
    }));
    
    logger.info(`Sending ${eventsWithTimestamps.length} sample events...`);
    
    for (let i = 0; i < eventsWithTimestamps.length; i++) {
      const event = eventsWithTimestamps[i];
      
      if (event.event_type === 'purchase') {
        await producer.sendPurchaseEvent(
          event.product_id,
          event.quantity,
          event.unit_price,
          event.timestamp
        );
      } else {
        await producer.sendSaleEvent(
          event.product_id,
          event.quantity,
          event.timestamp
        );
      }
      
      logger.info(`Event ${i + 1}/${eventsWithTimestamps.length} sent: ${event.event_type} ${event.product_id} (${event.quantity} units)`);
      
      // Small delay between events
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    
    logger.info('All sample events sent successfully!');
    logger.info('Check your consumer logs to see the FIFO processing in action');
    
  } catch (error) {
    logger.error('Failed to generate sample events:', error);
    process.exit(1);
  }
}

// Command line interface
async function main() {
  const args = process.argv.slice(2);
  const command = args[0];
  
  const producer = new InventoryEventProducer();
  
  try {
    switch (command) {
      case 'purchase':
        const [productId, quantity, unitPrice] = args.slice(1);
        if (!productId || !quantity || !unitPrice) {
          console.log('Usage: npm run kafka:producer purchase <product_id> <quantity> <unit_price>');
          process.exit(1);
        }
        await producer.sendPurchaseEvent(productId, parseInt(quantity), parseFloat(unitPrice));
        break;
        
      case 'sale':
        const [saleProductId, saleQuantity] = args.slice(1);
        if (!saleProductId || !saleQuantity) {
          console.log('Usage: npm run kafka:producer sale <product_id> <quantity>');
          process.exit(1);
        }
        await producer.sendSaleEvent(saleProductId, parseInt(saleQuantity));
        break;
        
      case 'demo':
      case 'sample':
        await generateSampleEvents();
        break;
        
      default:
        console.log('Available commands:');
        console.log('  npm run kafka:producer purchase <product_id> <quantity> <unit_price>');
        console.log('  npm run kafka:producer sale <product_id> <quantity>');
        console.log('  npm run kafka:producer demo  # Generate sample events');
        break;
    }
    
    process.exit(0);
  } catch (error) {
    logger.error('Producer command failed:', error);
    process.exit(1);
  }
}

// Run if this file is executed directly
if (require.main === module) {
  main();
}

module.exports = InventoryEventProducer;