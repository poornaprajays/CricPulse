const { createMemoryStore } = require("./memoryStore");
const { createPostgresStore } = require("./postgresStore");

function createStore(config) {
  if (config.databaseUrl) {
    return createPostgresStore(config.databaseUrl);
  }
  return createMemoryStore({ dataFile: config.dataFile });
}

module.exports = { createStore };
