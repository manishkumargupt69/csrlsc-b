const ExcelJS = require('exceljs');
const fs = require('fs');
const csv = require('csv-parser');

function normalizeHeader(value) {
    return String(value || '')
        .toLowerCase()
        .replace(/\s+/g, '')
        .replace(/\*/g, '')
        .trim();
}

function parseCSV(filePath) {
    return new Promise((resolve, reject) => {
        const rows = [];
        fs.createReadStream(filePath)
            .pipe(csv())
            .on('data', (row) => {
                const converted = {};
                Object.keys(row).forEach((key) => {
                    const cellValue = row[key];
                    if (cellValue === '' || cellValue === null || cellValue === undefined) {
                        converted[key] = null;
                    } else if (!isNaN(cellValue) && cellValue.trim() !== '') {
                        converted[key] = Number(cellValue);
                    } else {
                        converted[key] = cellValue.trim();
                    }
                });
                rows.push(converted);
            })
            .on('end', () => resolve(rows))
            .on('error', reject);
    });
}

async function readConfiguredSpreadsheet({ filePath, fileType, columns, normalizeCellValue }) {
    const isCSV = fileType === '.csv';
    let headers = [];
    const dataRows = [];

    if (isCSV) {
        const rawRows = await parseCSV(filePath);
        if (!rawRows.length) {
            return { headers, dataRows };
        }

        headers = Object.keys(rawRows[0]).map(normalizeHeader);
        rawRows.forEach((row, index) => {
            const rowData = {};
            columns.forEach((col) => {
                const matchedKey = Object.keys(row).find((key) => {
                    const normKey = normalizeHeader(key);
                    return normKey === normalizeHeader(col.header) || normKey === normalizeHeader(col.key);
                });
                const value = matchedKey ? row[matchedKey] : null;
                rowData[col.key] = normalizeCellValue(value, col.type);
            });
            dataRows.push({ rowIndex: index + 2, rowData });
        });

        return { headers, dataRows };
    }

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);
    const worksheet = workbook.worksheets[0];

    if (worksheet.rowCount <= 1) {
        return { headers, dataRows };
    }

    const headerRow = worksheet.getRow(1);
    const headerColumnByName = new Map();
    headers = [];

    headerRow.eachCell((cell, colNumber) => {
        const normalizedHeader = normalizeHeader(cell.value);
        if (!normalizedHeader) return;
        headers.push(normalizedHeader);
        headerColumnByName.set(normalizedHeader, colNumber);
    });

    for (let i = 2; i <= worksheet.rowCount; i += 1) {
        const row = worksheet.getRow(i);
        const rowData = {};
        columns.forEach((col) => {
            const columnNumber = headerColumnByName.get(normalizeHeader(col.header)) ||
                                 headerColumnByName.get(normalizeHeader(col.key));
            const value = columnNumber ? row.getCell(columnNumber).value : null;
            rowData[col.key] = normalizeCellValue(value, col.type);
        });
        dataRows.push({ rowIndex: i, rowData });
    }

    return { headers, dataRows };
}

async function readConfiguredMultiSheetSpreadsheet({ filePath, sheetsConfig, normalizeCellValue }) {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);

    const result = {
        sheets: {},
        missingSheets: []
    };

    for (const [sheetKey, sheetDef] of Object.entries(sheetsConfig)) {
        const targetSheetName = sheetDef.sheetName || sheetKey;
        const worksheet = workbook.worksheets.find(
            (ws) => String(ws.name || '').trim().toLowerCase() === targetSheetName.trim().toLowerCase()
        );

        if (!worksheet) {
            result.missingSheets.push(targetSheetName);
            result.sheets[sheetKey] = { sheetName: targetSheetName, headers: [], dataRows: [] };
            continue;
        }

        let headers = [];
        const dataRows = [];

        if (worksheet.rowCount > 1) {
            const headerRow = worksheet.getRow(1);
            const headerColumnByName = new Map();

            headerRow.eachCell((cell, colNumber) => {
                const normalizedHeader = normalizeHeader(cell.value);
                if (!normalizedHeader) return;
                headers.push(normalizedHeader);
                headerColumnByName.set(normalizedHeader, colNumber);
            });

            const columns = sheetDef.columns || [];
            for (let i = 2; i <= worksheet.rowCount; i += 1) {
                const row = worksheet.getRow(i);

                let hasValue = false;
                const rowData = {};
                columns.forEach((col) => {
                    const columnNumber = headerColumnByName.get(normalizeHeader(col.header)) ||
                                         headerColumnByName.get(normalizeHeader(col.key));
                    let cellVal = columnNumber ? row.getCell(columnNumber).value : null;
                    if (cellVal && typeof cellVal === 'object') {
                        if (cellVal.result !== undefined) cellVal = cellVal.result;
                        else if (cellVal.text !== undefined) cellVal = cellVal.text;
                    }
                    if (cellVal !== null && cellVal !== undefined && String(cellVal).trim() !== '') {
                        hasValue = true;
                    }
                    rowData[col.key] = typeof normalizeCellValue === 'function'
                        ? normalizeCellValue(cellVal, col.type)
                        : cellVal;
                });

                if (hasValue) {
                    dataRows.push({ rowIndex: i, rowData });
                }
            }
        }

        result.sheets[sheetKey] = {
            sheetName: targetSheetName,
            headers,
            dataRows
        };
    }

    return result;
}

module.exports = {
    readConfiguredSpreadsheet,
    readConfiguredMultiSheetSpreadsheet,
    normalizeHeader,
};
