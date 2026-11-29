const fs = require('fs');
const path = require('path');
const mkdirp = require('mkdirp');
const moment = require('moment');
const { stringify } = require('csv-stringify/sync');
const prisma = require('../prisma/prisma');
const tableSettingMap = require('./tableSettingMap');
const logger = require('../logging/winstonLogger')('[CsvService]');
const AppError = require('../errors/AppError');
const { formatReportValue } = require('./reportValueFormatter');

// Helper function to access nested fields and handle arrays
function getNestedValue(obj, field, defaultValue = '') {
    const value = field.split('.').reduce((acc, part) => {
        if (acc && Array.isArray(acc)) {
            // Handle array index like 'users.0.name'
            const index = parseInt(part, 10);
            return acc[index] ?? defaultValue;
        }
        return acc?.[part] ?? defaultValue;
    }, obj);

    return formatReportValue(value);
}

// Helper function to save the CSV content and return the result via callback
function saveCSVAndReturnCallback(csvContent, clientId, folderType, reportName, callback) {
    const dir = path.join('reports', clientId.toString(), folderType);
    const filename = `${reportName}_${moment().format('YYYYMMDD_HHmmss')}.csv`;
    const absDirPath = path.join(__dirname, '..', '..', '..', 'files', dir);
    mkdirp.sync(absDirPath);

    const filePath = path.join(absDirPath, filename);
    logger.debug(`Writing CSV file to ${filePath}`);

    try {
        fs.writeFileSync(filePath, csvContent, 'utf8');
        const url = `/${path.posix.join('files', 'reports', clientId.toString(), folderType, filename)}`;
        callback({ url, dir, filename });
    } catch (err) {
        logger.error(`CSV write error: ${err.message}`);
        callback({ error: true, message: 'Failed to write CSV file.' });
    }
}

// Main function to export table data to CSV
module.exports.exportTableToCSV = async function (data, clientId, tableName, tableSettingName = null) {
    return new Promise(async (resolve, reject) => {
        try {
            if (!Array.isArray(data) || data.length === 0) {
                return reject(AppError.badRequest('No data provided'));
            }

            const table = tableSettingName || tableSettingMap[tableName] || tableName;
            if (!table) {
                return reject(AppError.notFound(`No table setting mapping found for ${tableName}`));
            }
            // Fetch table setting
            let settingRecord = await prisma.MST_CFG_TableSetting.findFirst({
                where: { tableName: table },
            });

            if (!settingRecord && table !== tableName) {
                settingRecord = await prisma.MST_CFG_TableSetting.findFirst({
                    where: { tableName: tableName },
                });
            }

            // Filter selected fields (we only want the fields that are not hidden and not nested)
            let selectedFields = Array.isArray(settingRecord?.settings)
                ? settingRecord.settings.filter(f => f.hide === false && f.isNested === false)
                : [];

            if (selectedFields.length === 0 && data && data.length > 0) {
                const sampleRow = data[0];
                const keys = Object.keys(sampleRow).filter(k => typeof sampleRow[k] !== 'object' || sampleRow[k] === null);
                selectedFields = keys.map(k => ({ label: k, headerName: k, field: k, hide: false, isNested: false }));
            }

            if (selectedFields.length === 0) {
                return reject(AppError.notFound('No selected fields in table setting'));
            }

            const headers = selectedFields.map(f => f.label || f.headerName);
            const keys = selectedFields.map(f => f.field);

            // If you want to reorder them so that the first column comes first, adjust the order here
            const firstColumnIndex = 0;  // Index of the column you want as the first column (0 is first column)
            const sortedHeaders = [headers[firstColumnIndex], ...headers.slice(0, firstColumnIndex), ...headers.slice(firstColumnIndex + 1)];
            const sortedKeys = [keys[firstColumnIndex], ...keys.slice(0, firstColumnIndex), ...keys.slice(firstColumnIndex + 1)];

            // Map records to the selected fields based on the new order
            const records = data.map(row => sortedKeys.map(k => getNestedValue(row, k)));

            // Prepare the final rows for the CSV
            const finalRows = [sortedHeaders, ...records];  // Directly use sorted headers

            // Convert the rows to CSV format
            const csvContent = stringify(finalRows, { header: false });

            // Save the CSV file and invoke the callback
            saveCSVAndReturnCallback(csvContent, clientId, tableName, tableName, (result) => {
                if (result?.error) {
                    reject(AppError.internal(result.message));
                } else {
                    resolve(result);
                }
            });

        } catch (err) {
            logger.error(`Unexpected CSV error: ${err.message}`);
            reject(AppError.internal('Unexpected CSV export error'));
        }
    });
};


