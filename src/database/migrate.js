require('dotenv').config();
const { query, testConnection } = require('../config/database');
const logger = require('../utils/logger');
const bcrypt = require('bcrypt');

const createTables = async () => {
  try {
    // Test connection first
    const isConnected = await testConnection();
    if (!isConnected) {
      throw new Error('Cannot connect to database');
    }

    logger.info('Starting database migration...');

    // Create Users table
    await query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        username VARCHAR(50) UNIQUE NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        role VARCHAR(20) DEFAULT 'user',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    logger.info(' Users table created');

    // Create Products table
    await query(`
      CREATE TABLE IF NOT EXISTS products (
        id SERIAL PRIMARY KEY,
        product_id VARCHAR(50) UNIQUE NOT NULL,
        name VARCHAR(255),
        description TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    logger.info('Products table created');

    // Create Inventory Batches table (for FIFO tracking)
    await query(`
      CREATE TABLE IF NOT EXISTS inventory_batches (
        id SERIAL PRIMARY KEY,
        product_id VARCHAR(50) NOT NULL,
        quantity_purchased INTEGER NOT NULL,
        quantity_remaining INTEGER NOT NULL,
        unit_price DECIMAL(10,2) NOT NULL,
        purchase_timestamp TIMESTAMP NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (product_id) REFERENCES products(product_id) ON DELETE CASCADE
      )
    `);
    logger.info('Inventory Batches table created');

    // Create Sales table
    await query(`
      CREATE TABLE IF NOT EXISTS sales (
        id SERIAL PRIMARY KEY,
        product_id VARCHAR(50) NOT NULL,
        quantity_sold INTEGER NOT NULL,
        total_cost DECIMAL(10,2) NOT NULL,
        average_unit_cost DECIMAL(10,2) NOT NULL,
        sale_timestamp TIMESTAMP NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (product_id) REFERENCES products(product_id) ON DELETE CASCADE
      )
    `);
    logger.info('Sales table created');

    // Create Sale Batch Details table (tracks which batches were used for each sale)
    await query(`
      CREATE TABLE IF NOT EXISTS sale_batch_details (
        id SERIAL PRIMARY KEY,
        sale_id INTEGER NOT NULL,
        batch_id INTEGER NOT NULL,
        quantity_used INTEGER NOT NULL,
        unit_price DECIMAL(10,2) NOT NULL,
        total_cost DECIMAL(10,2) NOT NULL,
        FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE,
        FOREIGN KEY (batch_id) REFERENCES inventory_batches(id) ON DELETE CASCADE
      )
    `);
    logger.info('Sale Batch Details table created');

    // Create indexes for better performance
    await query(`
      CREATE INDEX IF NOT EXISTS idx_inventory_batches_product_id 
      ON inventory_batches(product_id)
    `);
    
    await query(`
      CREATE INDEX IF NOT EXISTS idx_inventory_batches_timestamp 
      ON inventory_batches(purchase_timestamp)
    `);
    
    await query(`
      CREATE INDEX IF NOT EXISTS idx_sales_product_id 
      ON sales(product_id)
    `);
    
    await query(`
      CREATE INDEX IF NOT EXISTS idx_sales_timestamp 
      ON sales(sale_timestamp)
    `);
    
    logger.info('Database indexes created');

    // Create default admin user
    const defaultUsername = process.env.DEFAULT_ADMIN_USERNAME || 'admin';
    const defaultPassword = process.env.DEFAULT_ADMIN_PASSWORD || 'admin123';
    
    // Check if admin user already exists
    const existingUser = await query(
      'SELECT id FROM users WHERE username = $1',
      [defaultUsername]
    );

    if (existingUser.rows.length === 0) {
      const saltRounds = 12;
      const hashedPassword = await bcrypt.hash(defaultPassword, saltRounds);
      
      await query(
        'INSERT INTO users (username, password_hash, role) VALUES ($1, $2, $3)',
        [defaultUsername, hashedPassword, 'admin']
      );
      
      logger.info(`Default admin user created: ${defaultUsername}`);
    } else {
      logger.info('Admin user already exists');
    }

    // Insert some sample products
    const sampleProducts = [
      { product_id: 'PRD001', name: 'Widget A', description: 'Basic widget' },
      { product_id: 'PRD002', name: 'Widget B', description: 'Advanced widget' },
      { product_id: 'PRD003', name: 'Gadget X', description: 'Electronic gadget' },
    ];

    for (const product of sampleProducts) {
      try {
        await query(
          'INSERT INTO products (product_id, name, description) VALUES ($1, $2, $3) ON CONFLICT (product_id) DO NOTHING',
          [product.product_id, product.name, product.description]
        );
      } catch (error) {
        // Ignore duplicate key errors
        if (!error.message.includes('duplicate key')) {
          throw error;
        }
      }
    }
    logger.info('Sample products inserted');

    logger.info('Database migration completed successfully!');
    logger.info(`Default login credentials: ${defaultUsername} / ${defaultPassword}`);
    
  } catch (error) {
    logger.error('Database migration failed:', error);
    throw error;
  }
};

// Run migration if this file is executed directly
if (require.main === module) {
  createTables()
    .then(() => {
      logger.info('Migration script completed');
      process.exit(0);
    })
    .catch((error) => {
      logger.error('Migration script failed:', error);
      process.exit(1);
    });
}

module.exports = { createTables };