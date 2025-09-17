const { Kafka, logLevel } = require('kafkajs');
const logger = require('../utils/logger');

// Kafka configuration
const kafkaConfig = {
  clientId: process.env.KAFKA_CLIENT_ID || 'inventory-management-backend',
  brokers: (process.env.KAFKA_BROKERS || 'localhost:9092').split(','),
  logLevel: logLevel.WARN,
  retry: {
    initialRetryTime: 100,
    retries: 8,
  },
};

// Create Kafka instance
const kafka = new Kafka(kafkaConfig);

// Create producer
const producer = kafka.producer({
  maxInFlightRequests: 1,
  idempotent: true,
  transactionTimeout: 30000,
});

// Create consumer
const consumer = kafka.consumer({
  groupId: process.env.KAFKA_GROUP_ID || 'inventory-consumer-group',
  sessionTimeout: 30000,
  heartbeatInterval: 3000,
});

// Topics
const TOPICS = {
  INVENTORY_EVENTS: process.env.KAFKA_TOPIC || 'inventory-events',
};

// Initialize Kafka producer
const initProducer = async () => {
  try {
    await producer.connect();
    logger.info('Kafka producer connected successfully');
    return true;
  } catch (error) {
    logger.error('Failed to connect Kafka producer:', error);
    return false;
  }
};

// Initialize Kafka consumer
const initConsumer = async () => {
  try {
    await consumer.connect();
    await consumer.subscribe({ 
      topics: [TOPICS.INVENTORY_EVENTS],
      fromBeginning: false 
    });
    logger.info('Kafka consumer connected and subscribed successfully');
    return true;
  } catch (error) {
    logger.error('Failed to connect Kafka consumer:', error);
    return false;
  }
};

// Send message to Kafka
const sendMessage = async (topic, message) => {
  try {
    const result = await producer.send({
      topic,
      messages: [
        {
          key: message.product_id,
          value: JSON.stringify(message),
          timestamp: Date.now().toString(),
        },
      ],
    });
    logger.info('Message sent to Kafka:', { topic, messageId: result[0].baseOffset });
    return result;
  } catch (error) {
    logger.error('Failed to send message to Kafka:', error);
    throw error;
  }
};

// Graceful shutdown
const shutdown = async () => {
  logger.info('Shutting down Kafka connections...');
  try {
    await Promise.all([
      producer.disconnect(),
      consumer.disconnect(),
    ]);
    logger.info('Kafka connections closed successfully');
  } catch (error) {
    logger.error('Error during Kafka shutdown:', error);
  }
};

// Handle process termination
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

module.exports = {
  kafka,
  producer,
  consumer,
  TOPICS,
  initProducer,
  initConsumer,
  sendMessage,
  shutdown,
};