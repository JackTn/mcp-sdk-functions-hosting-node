import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import sql from "mssql";
import { DefaultAzureCredential } from "@azure/identity";

const NWS_API_BASE = "https://api.weather.gov";
const USER_AGENT = "weather-app/1.0";

// SQL Server configuration
interface SqlServerConfig {
  server: string;
  database: string;
  port?: number;
  options?: {
    encrypt?: boolean;
    trustServerCertificate?: boolean;
  };
}

// Get SQL Server connection configuration from environment variables
const getSqlServerConfig = (): SqlServerConfig => {
  const server = process.env.SQL_SERVER_NAME;
  const database = process.env.SQL_DATABASE_NAME;
  const port = process.env.SQL_SERVER_PORT ? parseInt(process.env.SQL_SERVER_PORT) : 1433;

  if (!server || !database) {
    throw new Error("SQL_SERVER_NAME and SQL_DATABASE_NAME environment variables are required");
  }

  return {
    server,
    database,
    port,
    options: {
      encrypt: true, // Always use encryption for Azure SQL
      trustServerCertificate: false, // Don't trust self-signed certificates
    },
  };
};

// Create SQL Server connection pool with MSI authentication
const createSqlConnection = async (): Promise<sql.ConnectionPool> => {
  const config = getSqlServerConfig();
  const credential = new DefaultAzureCredential();
  
  // Get access token for SQL Server
  const tokenResponse = await credential.getToken("https://database.windows.net/");
  
  const sqlConfig: sql.config = {
    server: config.server,
    database: config.database,
    port: config.port,
    authentication: {
      type: "azure-active-directory-access-token",
      options: {
        token: tokenResponse.token,
      },
    },
    options: {
      ...config.options,
      enableArithAbort: true,
    },
    pool: {
      max: 10,
      min: 0,
      idleTimeoutMillis: 30000,
    },
  };

  const pool = new sql.ConnectionPool(sqlConfig);
  await pool.connect();
  return pool;
};

// Format SQL query results as a table
const formatQueryResults = (recordset: any[]): string => {
  if (!recordset || recordset.length === 0) {
    return "No results found.";
  }

  // Get column names from the first record
  const columns = Object.keys(recordset[0]);
  
  // Calculate column widths
  const columnWidths = columns.map(col => {
    const headerWidth = col.length;
    const dataWidth = Math.max(...recordset.map(row => 
      row[col] ? String(row[col]).length : 0
    ));
    return Math.max(headerWidth, dataWidth, 3); // Minimum width of 3
  });

  // Create header row
  const headerRow = columns.map((col, i) => 
    col.padEnd(columnWidths[i])
  ).join(" | ");
  
  // Create separator row
  const separatorRow = columnWidths.map(width => 
    "-".repeat(width)
  ).join("-|-");

  // Create data rows
  const dataRows = recordset.map(row => 
    columns.map((col, i) => {
      const value = row[col] === null || row[col] === undefined ? "NULL" : String(row[col]);
      return value.padEnd(columnWidths[i]);
    }).join(" | ")
  );

  return [
    headerRow,
    separatorRow,
    ...dataRows,
    "",
    `${recordset.length} row(s) returned.`
  ].join("\n");
};

// Function to create a new server instance for each request (stateless)
export const createServer = () => {
  const server = new McpServer({
    name: "multi-service",
    version: "1.0.0",
    capabilities: {
      resources: {},
      tools: {},
    },
  });

  server.tool(
    "execute-sql-query",
    "Execute a SQL query against the configured SQL Server database using Managed Service Identity authentication",
    {
      query: z.string().describe("The SQL query to execute (SELECT, INSERT, UPDATE, DELETE statements)"),
    },
    async ({ query }) => {
      let pool: sql.ConnectionPool | null = null;

      try {
        // Validate that the query is not empty
        if (!query.trim()) {
          return {
            content: [
              {
                type: "text",
                text: "Error: SQL query cannot be empty.",
              },
            ],
          };
        }

        // Create connection to SQL Server with MSI authentication
        pool = await createSqlConnection();
        
        // Execute the query
        const request = pool.request();
        const result = await request.query(query);

        // Handle different types of operations
        if (result.recordset && result.recordset.length > 0) {
          // SELECT operation - format and return results
          const formattedResults = formatQueryResults(result.recordset);
          return {
            content: [
              {
                type: "text",
                text: `Query executed successfully:\n\n${formattedResults}`,
              },
            ],
          };
        } else if (result.rowsAffected && result.rowsAffected.length > 0) {
          // INSERT/UPDATE/DELETE operation - return affected rows count
          const totalAffected = result.rowsAffected.reduce((sum, count) => sum + count, 0);
          return {
            content: [
              {
                type: "text",
                text: `Query executed successfully. ${totalAffected} row(s) affected.`,
              },
            ],
          };
        } else {
          // Other operations (e.g., DDL statements)
          return {
            content: [
              {
                type: "text",
                text: "Query executed successfully.",
              },
            ],
          };
        }

      } catch (error) {
        console.error("Error executing SQL query:", error);
        
        // Provide more specific error messages
        let errorMessage = "Failed to execute SQL query.";
        
        if (error instanceof Error) {
          if (error.message.includes("Login failed")) {
            errorMessage = "Authentication failed. Please ensure the Managed Identity has proper permissions on the SQL Server.";
          } else if (error.message.includes("Invalid object name")) {
            errorMessage = `SQL Error: ${error.message}. Please check that the table/view exists and you have access to it.`;
          } else if (error.message.includes("Incorrect syntax")) {
            errorMessage = `SQL Syntax Error: ${error.message}. Please check your SQL query syntax.`;
          } else {
            errorMessage = `Error: ${error.message}`;
          }
        }

        return {
          content: [
            {
              type: "text",
              text: errorMessage,
            },
          ],
        };
      } finally {
        // Clean up the connection pool
        if (pool) {
          try {
            await pool.close();
          } catch (closeError) {
            console.error("Error closing SQL connection pool:", closeError);
          }
        }
      }
    },
  );

  server.tool(
    "get-alerts",
    "Get weather alerts for a state",
    {
      state: z.string().length(2).describe("Two-letter state code (e.g. CA, NY)"),
    },
    async ({ state }) => {
      const stateCode = state.toUpperCase();
      const alertsUrl = `${NWS_API_BASE}/alerts?area=${stateCode}`;
      const alertsData = await makeNWSRequest<AlertsResponse>(alertsUrl);

      if (!alertsData) {
        return {
          content: [
            {
              type: "text",
              text: "Failed to retrieve alerts data",
            },
          ],
        };
      }

      const features = alertsData.features || [];
      if (features.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: `No active alerts for ${stateCode}`,
            },
          ],
        };
      }

      const formattedAlerts = features.map(formatAlert);
      const alertsText = `Active alerts for ${stateCode}:\n\n${formattedAlerts.join("\n")}`;

      return {
        content: [
          {
            type: "text",
            text: alertsText,
          },
        ],
      };
    },
  );

  server.tool(
    "get-forecast",
    "Get weather forecast for a location",
    {
      latitude: z.number().min(-90).max(90).describe("Latitude of the location"),
      longitude: z
        .number()
        .min(-180)
        .max(180)
        .describe("Longitude of the location"),
    },
    async ({ latitude, longitude }) => {
      // Get grid point data
      const pointsUrl = `${NWS_API_BASE}/points/${latitude.toFixed(4)},${longitude.toFixed(4)}`;
      const pointsData = await makeNWSRequest<PointsResponse>(pointsUrl);

      if (!pointsData) {
        return {
          content: [
            {
              type: "text",
              text: `Failed to retrieve grid point data for coordinates: ${latitude}, ${longitude}. This location may not be supported by the NWS API (only US locations are supported).`,
            },
          ],
        };
      }

      const forecastUrl = pointsData.properties?.forecast;
      if (!forecastUrl) {
        return {
          content: [
            {
              type: "text",
              text: "Failed to get forecast URL from grid point data",
            },
          ],
        };
      }

      // Get forecast data
      const forecastData = await makeNWSRequest<ForecastResponse>(forecastUrl);
      if (!forecastData) {
        return {
          content: [
            {
              type: "text",
              text: "Failed to retrieve forecast data",
            },
          ],
        };
      }

      const periods = forecastData.properties?.periods || [];
      if (periods.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: "No forecast periods available",
            },
          ],
        };
      }

      // Format forecast periods
      const formattedForecast = periods.map((period: ForecastPeriod) =>
        [
          `${period.name || "Unknown"}:`,
          `Temperature: ${period.temperature || "Unknown"}°${period.temperatureUnit || "F"}`,
          `Wind: ${period.windSpeed || "Unknown"} ${period.windDirection || ""}`,
          `${period.shortForecast || "No forecast available"}`,
          "---",
        ].join("\n"),
      );

      const forecastText = `Forecast for ${latitude}, ${longitude}:\n\n${formattedForecast.join("\n")}`;

      return {
        content: [
          {
            type: "text",
            text: forecastText,
          },
        ],
      };
    },
  );

  return server;
}

// Helper function for making NWS API requests
async function makeNWSRequest<T>(url: string): Promise<T | null> {
  const headers = {
    "User-Agent": USER_AGENT,
    Accept: "application/geo+json",
  };

  try {
    const response = await fetch(url, { headers });
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }
    return (await response.json()) as T;
  } catch (error) {
    console.error("Error making NWS request:", error);
    return null;
  }
}

interface AlertFeature {
  properties: {
    event?: string;
    areaDesc?: string;
    severity?: string;
    status?: string;
    headline?: string;
  };
}

// Format alert data
function formatAlert(feature: AlertFeature): string {
  const props = feature.properties;
  return [
    `Event: ${props.event || "Unknown"}`,
    `Area: ${props.areaDesc || "Unknown"}`,
    `Severity: ${props.severity || "Unknown"}`,
    `Status: ${props.status || "Unknown"}`,
    `Headline: ${props.headline || "No headline"}`,
    "---",
  ].join("\n");
}

interface ForecastPeriod {
  name?: string;
  temperature?: number;
  temperatureUnit?: string;
  windSpeed?: string;
  windDirection?: string;
  shortForecast?: string;
}

interface AlertsResponse {
  features: AlertFeature[];
}

interface PointsResponse {
  properties: {
    forecast?: string;
  };
}

interface ForecastResponse {
  properties: {
    periods: ForecastPeriod[];
  };
}