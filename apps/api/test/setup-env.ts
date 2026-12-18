process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://taxflow:taxflow@localhost:5432/taxflow_test?schema=public';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-123456';
process.env.QUEUE_DISABLED = '1';
process.env.THROTTLE_DISABLED = '1';
process.env.STORAGE_LOCAL_DIR = '/tmp/taxflow-test-storage';
process.env.CORS_ORIGINS = 'http://localhost:3000';
process.env.TOOLS_DATA_DIR = '/tmp/taxflow-test-tools';
process.env.TAXAI_ENABLED = '1';
