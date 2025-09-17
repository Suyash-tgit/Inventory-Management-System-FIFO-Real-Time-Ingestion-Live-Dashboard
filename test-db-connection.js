require('dotenv').config();
const { Pool } = require('pg');

// Test database connection with detailed error reporting
async function testDatabaseConnection() {
  console.log('Testing database connection...');
  console.log('Connection details:');
  console.log(`   Host: ${process.env.DB_HOST || 'localhost'}`);
  console.log(`   Port: ${process.env.DB_PORT || 5432}`);
  console.log(`   Database: ${process.env.DB_NAME || 'inventory_management'}`);
  console.log(`   User: ${process.env.DB_USER || 'postgres'}`);
  console.log(`   Password: ${'*'.repeat((process.env.DB_PASSWORD || '').length)}`);
  console.log('');

  const pool = new Pool({
    host: process.env.DB_HOST || 'localhost',
    port: process.env.DB_PORT || 5432,
    database: process.env.DB_NAME || 'inventory_management',
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD,
    max: 1, // Just one connection for testing
    connectionTimeoutMillis: 5000,
  });

  try {
    console.log('🔌 Attempting to connect...');
    const client = await pool.connect();
    console.log('Database connection successful!');
    
    console.log('Testing query...');
    const result = await client.query('SELECT NOW() as current_time, version() as postgres_version');
    console.log('Query successful!');
    console.log(`   Current time: ${result.rows[0].current_time}`);
    console.log(`   PostgreSQL version: ${result.rows[0].postgres_version.split(',')[0]}`);
    
    client.release();
    await pool.end();
    
    console.log('');
    console.log('Database connection test passed! You can now run migrations.');
    process.exit(0);
    
  } catch (error) {
    console.log('');
    console.error('Database connection failed!');
    console.error('');
    
    if (error.code === 'ECONNREFUSED') {
      console.error(' Connection refused - PostgreSQL is not running or wrong host/port');
      console.error('   Solutions:');
      console.error('   1. Start PostgreSQL service');
      console.error('   2. Check if PostgreSQL is installed');
      console.error('   3. Verify host and port in .env file');
    } else if (error.code === 'ENOTFOUND') {
      console.error(' Host not found - Check DB_HOST in .env file');
    } else if (error.code === '28P01') {
      console.error('Authentication failed - Check username/password in .env file');
    } else if (error.code === '3D000') {
      console.error('Database does not exist - Create the database first');
      console.error('   Run: createdb -U postgres inventory_management');
    } else {
      console.error('Unexpected error:', error.message);
      console.error('   Error code:', error.code);
    }
    
    console.error('');
    console.error('Troubleshooting steps:');
    console.error('1. Ensure PostgreSQL is installed and running');
    console.error('2. Create the database: createdb -U postgres inventory_management');
    console.error('3. Update .env file with correct credentials');
    console.error('4. Test connection again: node test-db-connection.js');
    
    await pool.end();
    process.exit(1);
  }
}

testDatabaseConnection();