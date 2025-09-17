const { consumer, TOPICS, initConsumer } = require('../config/kafka');
const fifoService = require('../services/fifoService');
const logger = require('../utils/logger');

class KafkaConsumer {
  constructor() {
    this.isRunning = false;
  }

  async start() {
    try {
      // Initialize consumer
      const initialized = await initConsumer();
      if (!initialized) {
        throw new Error('Failed to initialize Kafka consumer');
      }

      this.isRunning = true;
      logger.info('Starting Kafka consumer...');

      // Start consuming messages
      await consumer.run({
        eachMessage: async ({ topic, partition, message }) => {
          await this.processMessage(topic, partition, message);
        },
      });

      logger.info('Kafka consumer started successfully');
    } catch (error) {
      logger.error('Failed to start Kafka consumer:', error);
      this.isRunning = false;
      throw error;
    }
  }

  async processMessage(topic, partition, message) {
    try {
      const messageValue = message.value.toString();
      logger.info(`Received message from topic ${topic}, partition ${partition}:, messageValue`);

      // Parse the JSON message
      let eventData;
      try {
        eventData = JSON.parse(messageValue);
      } catch (parseError) {
        logger.error('Failed to parse message JSON:', parseError);
        return; // Skip invalid messages
      }

      // Validate required fields
      if (!this.validateEventData(eventData)) {
        logger.error('Invalid event data:', eventData);
        return;
      }

      // Process the event based on type
      await this.handleInventoryEvent(eventData);

    } catch (error) {
      logger.error('Error processing Kafka message:', error);
      // In production, you might want to send failed messages to a dead letter queue
    }
  }

  validateEventData(eventData) {
    const { product_id, event_type, quantity, timestamp } = eventData;

    // Check required fields
    if (!product_id || !event_type || !quantity) {
      logger.error('Missing required fields in event data');
      return false;
    }

    // Validate event type
    if (!['purchase', 'sale'].includes(event_type)) {
      logger.error('Invalid event_type. Must be "purchase" or "sale"');
      return false;
    }

    // Validate quantity
    if (!Number.isInteger(quantity) || quantity <= 0) {
      logger.error('Invalid quantity. Must be a positive integer');
      return false;
    }

    // For purchase events, unit_price is required
    if (event_type === 'purchase') {
      const { unit_price } = eventData;
      if (!unit_price || typeof unit_price !== 'number' || unit_price <= 0) {
        logger.error('Invalid or missing unit_price for purchase event');
        return false;
      }
    }

    return true;
  }

  async handleInventoryEvent(eventData) {
    const { product_id, event_type, quantity, unit_price, timestamp } = eventData;
    
    // Parse timestamp or use current time
    const eventTimestamp = timestamp ? new Date(timestamp) : new Date();
    
    try {
      if (event_type === 'purchase') {
        logger.info(`Processing purchase event: ${product_id}, ${quantity} units at $${unit_price}`);
        
        const result = await fifoService.processPurchase(
          product_id,
          quantity,
          unit_price,
          eventTimestamp
        );
        
        logger.info('Purchase processed successfully:', result.message);
        
      } else if (event_type === 'sale') {
        logger.info(`Processing sale event: ${product_id}, ${quantity} units`);
        
        const result = await fifoService.processSale(
          product_id,
          quantity,
          eventTimestamp
        );
        
        logger.info('Sale processed successfully:', result.message);
      }
      
    } catch (error) {
      logger.error(`Failed to process ${event_type} event:, error`);
      
      // In a production system, you might want to:
      // 1. Send to dead letter queue
      // 2. Retry with exponential backoff
      // 3. Alert monitoring systems
      throw error;
    }
  }

  async stop() {
    if (this.isRunning) {
      logger.info('Stopping Kafka consumer...');
      try {
        await consumer.disconnect();
        this.isRunning = false;
        logger.info('Kafka consumer stopped successfully');
      } catch (error) {
        logger.error('Error stopping Kafka consumer:', error);
        throw error;
      }
    }
  }

  isConsumerRunning() {
    return this.isRunning;
  }
}

// Handle graceful shutdown
const kafkaConsumer = new KafkaConsumer();

process.on('SIGINT', async () => {
  logger.info('Received SIGINT, shutting down gracefully...');
  await kafkaConsumer.stop();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  logger.info('Received SIGTERM, shutting down gracefully...');
  await kafkaConsumer.stop();
  process.exit(0);
});

// Export the consumer instance
module.exports = kafkaConsumer;