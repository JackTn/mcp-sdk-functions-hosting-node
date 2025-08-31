# SQL Server MCP Tool Configuration

This MCP server now includes a powerful SQL query execution tool that connects to Azure SQL Server using Managed Service Identity (MSI) authentication.

## Features

- **Secure Authentication**: Uses Azure Managed Service Identity (MSI) - no passwords required
- **Query Execution**: Execute SELECT, INSERT, UPDATE, DELETE, and DDL statements
- **Formatted Results**: Query results are automatically formatted as readable tables
- **Error Handling**: Comprehensive error handling with detailed error messages
- **Connection Management**: Automatic connection pooling and cleanup

## Environment Variables

Configure the following environment variables for SQL Server connection:

```json
{
  "SQL_SERVER_NAME": "your-sql-server.database.windows.net",
  "SQL_DATABASE_NAME": "your-database-name", 
  "SQL_SERVER_PORT": "1433"
}
```

## Prerequisites

### 1. Azure SQL Server Setup

1. Create an Azure SQL Database
2. Enable Azure Active Directory authentication on your SQL Server
3. Grant the necessary permissions to your Managed Identity

### 2. Managed Identity Configuration

For **Azure Functions**:
```bash
# Enable system-assigned managed identity
az functionapp identity assign --name <function-app-name> --resource-group <resource-group>
```

For **Azure App Service**:
```bash
# Enable system-assigned managed identity
az webapp identity assign --name <app-name> --resource-group <resource-group>
```

### 3. SQL Server Permissions

Connect to your Azure SQL Database and grant permissions to the Managed Identity:

```sql
-- Create a user for the managed identity
CREATE USER [your-function-app-name] FROM EXTERNAL PROVIDER;

-- Grant necessary permissions (adjust as needed)
ALTER ROLE db_datareader ADD MEMBER [your-function-app-name];
ALTER ROLE db_datawriter ADD MEMBER [your-function-app-name];
ALTER ROLE db_ddladmin ADD MEMBER [your-function-app-name];
```

## Usage Examples

### Example 1: SELECT Query
```json
{
  "tool": "execute-sql-query",
  "arguments": {
    "query": "SELECT TOP 10 * FROM Users WHERE CreatedDate > '2024-01-01'"
  }
}
```

**Response:**
```
Query executed successfully:

Id | Name     | Email                | CreatedDate
---|----------|----------------------|------------
1  | John Doe | john.doe@email.com   | 2024-01-15
2  | Jane     | jane.smith@email.com | 2024-01-20

2 row(s) returned.
```

### Example 2: INSERT Query
```json
{
  "tool": "execute-sql-query", 
  "arguments": {
    "query": "INSERT INTO Users (Name, Email) VALUES ('Alice Johnson', 'alice@email.com')"
  }
}
```

**Response:**
```
Query executed successfully. 1 row(s) affected.
```

### Example 3: UPDATE Query
```json
{
  "tool": "execute-sql-query",
  "arguments": {
    "query": "UPDATE Users SET Email = 'newemail@email.com' WHERE Id = 1"
  }
}
```

**Response:**
```
Query executed successfully. 1 row(s) affected.
```

### Example 4: Complex JOIN Query
```json
{
  "tool": "execute-sql-query",
  "arguments": {
    "query": "SELECT u.Name, u.Email, p.Title FROM Users u INNER JOIN Posts p ON u.Id = p.UserId WHERE u.CreatedDate > '2024-01-01'"
  }
}
```

## Security Features

1. **No Hardcoded Credentials**: Uses Azure Managed Identity for authentication
2. **Encrypted Connections**: All connections use TLS encryption
3. **Connection Pooling**: Efficient connection management with automatic cleanup
4. **Parameter Validation**: Input validation to prevent basic injection attacks
5. **Error Sanitization**: Error messages don't expose sensitive information

## Error Handling

The tool provides specific error messages for common issues:

- **Authentication Errors**: "Authentication failed. Please ensure the Managed Identity has proper permissions"
- **SQL Syntax Errors**: "SQL Syntax Error: [details]"  
- **Object Not Found**: "SQL Error: Invalid object name [table]. Please check that the table/view exists"
- **General Errors**: Detailed error messages for troubleshooting

## Best Practices

1. **Use Parameterized Queries**: While this tool doesn't directly support parameters, ensure your queries are safe
2. **Least Privilege**: Grant only the minimum required permissions to the Managed Identity
3. **Query Optimization**: Use appropriate indexes and limit result sets for better performance
4. **Regular Monitoring**: Monitor query performance and database health
5. **Backup Strategy**: Ensure proper backup and recovery procedures are in place

## Local Development

For local development, you can use Azure CLI authentication:

```bash
# Login to Azure CLI
az login

# Set your subscription
az account set --subscription <subscription-id>
```

The `DefaultAzureCredential` will automatically use Azure CLI credentials when running locally.

## Deployment Notes

When deploying to Azure Functions:

1. Ensure the Function App has a system-assigned or user-assigned managed identity
2. Configure the environment variables in the Function App settings
3. Verify network connectivity between the Function App and SQL Server
4. Test the connection after deployment

## Troubleshooting

### Common Issues

1. **"Login failed"**: Check that the Managed Identity is properly configured and has permissions
2. **"Invalid object name"**: Verify the table/view exists and the identity has access
3. **Connection timeout**: Check network configuration and firewall rules
4. **Missing environment variables**: Ensure all required environment variables are set

### Debug Steps

1. Check Azure Function logs for detailed error messages
2. Verify Managed Identity configuration in Azure portal
3. Test SQL connectivity using Azure CLI or SSMS
4. Review SQL Server firewall rules and virtual network configuration
