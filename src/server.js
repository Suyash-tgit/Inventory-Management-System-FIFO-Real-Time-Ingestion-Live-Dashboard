require('dotenv').config();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

// Import utilities and config
const logger = require('./utils/logger');
const { testConnection } = require('./config/database');
const kafkaConsumer = require('./kafka/consumer');

// Import routes
const authRoutes = require('./routes/auth');
const productRoutes = require('./routes/products');
const inventoryRoutes = require('./routes/inventory');

// Initialize Express app
const app = express();
const PORT = process.env.PORT || 3000;

// Security middleware
app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" }
}));

// CORS configuration
app.use(cors({
  origin: process.env.NODE_ENV === 'production' 
    ? ['https://yourdomain.com', 'https://www.yourdomain.com'] // Replace with your frontend URLs
    : ['http://localhost:3000', 'http://localhost:3001', 'http://localhost:5173'], // Common frontend dev ports
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With']
}));

// Rate limiting
const limiter = rateLimit({
  windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS) || 15 * 60 * 1000, // 15 minutes
  max: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS) || 100, // Limit each IP to 100 requests per windowMs
  message: {
    success: false,
    message: 'Too many requests from this IP, please try again later.'
  },
  standardHeaders: true, // Return rate limit info in the RateLimit-* headers
  legacyHeaders: false, // Disable the X-RateLimit-* headers
});

app.use(limiter);

// Body parsing middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Request logging middleware
app.use((req, res, next) => {
  const startTime = Date.now();
  
  // Log request
  logger.info(`${req.method} ${req.path}`, {
    ip: req.ip,
    userAgent: req.get('User-Agent'),
    query: req.query,
    body: req.method === 'POST' || req.method === 'PUT' ? 
      { ...req.body, password: req.body.password ? '[REDACTED]' : undefined } : undefined
  });
  
  // Log response when finished
  res.on('finish', () => {
    const duration = Date.now() - startTime;
    logger.info(`${req.method} ${req.path} - ${res.statusCode} - ${duration}ms`);
  });
  
  next();
});

// Health check endpoint
app.get('/health', async (req, res) => {
  try {
    const dbHealth = await testConnection();
    const kafkaHealth = kafkaConsumer.isConsumerRunning();
    
    const health = {
      status: 'OK',
      timestamp: new Date().toISOString(),
      services: {
        database: dbHealth ? 'healthy' : 'unhealthy',
        kafka_consumer: kafkaHealth ? 'running' : 'stopped',
        api: 'healthy'
      },
      version: process.env.npm_package_version || '1.0.0',
      environment: process.env.NODE_ENV || 'development'
    };
    
    const statusCode = (dbHealth && kafkaHealth) ? 200 : 503;
    
    res.status(statusCode).json(health);
  } catch (error) {
    logger.error('Health check failed:', error);
    res.status(503).json({
      status: 'ERROR',
      timestamp: new Date().toISOString(),
      message: 'Service health check failed'
    });
  }
});

// API routes
app.use('/api/auth', authRoutes);
app.use('/api/products', productRoutes);
app.use('/api/inventory', inventoryRoutes);

// Root endpoint
app.get('/', (req, res) => {
  res.json({
    success: true,
    message: 'Inventory Management System API',
    version: '1.0.0',
    documentation: '/api/docs',
    health: '/health',
    endpoints: {
      auth: '/api/auth',
      products: '/api/products',
      inventory: '/api/inventory'
    },
    timestamp: new Date().toISOString()
  });
});

// API documentation endpoint
app.get('/api/docs', (req, res) => {
  res.json({
    title: 'Inventory Management System API Documentation',
    version: '1.0.0',
    description: 'FIFO-based inventory management system with Kafka integration',
    baseUrl: `${req.protocol}://${req.get('host')}/api`,
    endpoints: {
      authentication: {
        login: 'POST /auth/login',
        register: 'POST /auth/register (admin only)',
        me: 'GET /auth/me',
        users: 'GET /auth/users (admin only)'
      },
      products: {
        list: 'GET /products',
        create: 'POST /products (admin only)',
        get: 'GET /products/:productId',
        update: 'PUT /products/:productId (admin only)',
        delete: 'DELETE /products/:productId (admin only)',
        batches: 'GET /products/:productId/batches',
        sales: 'GET /products/:productId/sales'
      },
      inventory: {
        summary: 'GET /inventory/summary',
        productDetails: 'GET /inventory/product/:productId',
        transactions: 'GET /inventory/transactions',
        aging: 'GET /inventory/aging',
        saleDetails: 'GET /inventory/sales/:saleId',
        sendEvent: 'POST /inventory/events',
        sendBatchEvents: 'POST /inventory/events/batch',
        profitAnalysis: 'GET /inventory/profit-analysis',
        simulate: 'POST /inventory/simulate (admin only)'
      }
    },
    authentication: {
      type: 'Bearer Token',
      header: 'Authorization: Bearer <token>'
    },
    kafkaIntegration: {
      topic: process.env.KAFKA_TOPIC || 'inventory-events',
      eventTypes: ['purchase', 'sale'],
      sampleEvents: {
        purchase: {
          product_id: 'PRD001',
          event_type: 'purchase',
          quantity: 100,
          unit_price: 25.50,
          timestamp: '2025-01-01T10:00:00Z'
        },
        sale: {
          product_id: 'PRD001',
          event_type: 'sale',
          quantity: 50,
          timestamp: '2025-01-01T15:00:00Z'
        }
      }
    }
  });
});

// 404 handler
app.use((req, res) => {
  logger.warn(`404 Not Found: ${req.method} ${req.path}`);
  res.status(404).json({
    success: false,
    message: 'Endpoint not found',
    path: req.path,
    method: req.method,
    timestamp: new Date().toISOString()
  });
});

// Global error handler
app.use((error, req, res, next) => {
  logger.error('Unhandled error:', error);
  
  // Don't leak error details in production
  const isDevelopment = process.env.NODE_ENV === 'development';
  
  res.status(error.status || 500).json({
    success: false,
    message: isDevelopment ? error.message : 'Internal server error',
    ...(isDevelopment && { 
      stack: error.stack,
      details: error 
    }),
    timestamp: new Date().toISOString()
  });
});

// Graceful shutdown handler
const gracefulShutdown = async (signal) => {
  logger.info(`Received ${signal}. Starting graceful shutdown...`);
  
  try {
    // Stop accepting new requests
    server.close(async () => {
      logger.info('HTTP server closed');
      
      try {
        // Stop Kafka consumer
        await kafkaConsumer.stop();
        logger.info('Kafka consumer stopped');
        
        logger.info('Graceful shutdown completed');
        process.exit(0);
      } catch (error) {
        logger.error('Error during shutdown:', error);
        process.exit(1);
      }
    });
    
    // Force close after timeout
    setTimeout(() => {
      logger.error('Forced shutdown due to timeout');
      process.exit(1);
    }, 10000); // 10 seconds
    
  } catch (error) {
    logger.error('Error during graceful shutdown:', error);
    process.exit(1);
  }
};

// Start server
const startServer = async () => {
  try {
    // Test database connection
    logger.info('Testing database connection...');
    const dbConnected = await testConnection();
    if (!dbConnected) {
      throw new Error('Database connection failed');
    }
    
    // Start Kafka consumer
    logger.info('Starting Kafka consumer...');
    await kafkaConsumer.start().catch(error => {
      logger.warn('Kafka consumer failed to start:', error.message);
      logger.warn('Server will continue without Kafka consumer');
    });
    
    // Start HTTP server
    const server = app.listen(PORT, () => {
      logger.info(`Server started successfully!`);
      logger.info(`API running on port ${PORT}`);
      logger.info(`API URL: http://localhost:${PORT}`);
      logger.info(`Health check: http://localhost:${PORT}/health`);
      logger.info(`Documentation: http://localhost:${PORT}/api/docs`);
      logger.info(`Environment: ${process.env.NODE_ENV || 'development'}`);
    });
    
    // Handle graceful shutdown
    process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
    process.on('SIGINT', () => gracefulShutdown('SIGINT'));
    
    // Handle uncaught exceptions
    process.on('uncaughtException', (error) => {
      logger.error('Uncaught Exception:', error);
      gracefulShutdown('uncaughtException');
    });
    
    process.on('unhandledRejection', (reason, promise) => {
      logger.error('Unhandled Rejection at:', promise, 'reason:', reason);
      gracefulShutdown('unhandledRejection');
    });
    
    return server;
    
  } catch (error) {
    logger.error('Failed to start server:', error);
    process.exit(1);
  }
};

// Start the server
const server = startServer();

module.exports = app;