const Excel = require("exceljs");
const mkdirp = require("mkdirp");
const path = require("path");
const prisma = require('../prisma/prisma');
const moment = require("moment");
const tableSettingMap = require("./tableSettingMap");
const { formatReportValue } = require("./reportValueFormatter");

function sanitizeSheetName(name) {
    return name
        .replace(/['\[\]\*\?\/\\:]/g, "_")
        .replace(/\s+/g, "_")
        .substring(0, 31);
}

// Dot-notation extractor
function getNestedValue(obj, field) {
    let value = field.split(".").reduce((acc, part) => acc?.[part], obj);

    if (value instanceof Date) return formatDate(value);

    value = value ?? "";
    const str = String(value).trim();

    if (/^\d{4}-\d{2}-\d{2}$/.test(str) || /^\d{4}-\d{2}-\d{2}T/.test(str)) {
        const d = new Date(str);
        if (!isNaN(d)) return formatDate(d);
    }

    return formatReportValue(str);
}

function formatDate(date) {
    const day = String(date.getDate()).padStart(2, "0");
    const month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
        "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][date.getMonth()];
    return `${day}-${month}-${date.getFullYear()}`;
}

function calculateColumnWidths(headers, records) {
    return headers.map((header, col) => {
        let max = header.length;
        for (const row of records) {
            const val = row[col] ? String(row[col]) : "";
            if (val.length > max) max = val.length;
        }
        return Math.min(Math.max(max * 1.2, 10), 40);
    });
}

function createNestedSheet(workbook, name, arrayData, nestedSetting) {
    const ws = workbook.addWorksheet(sanitizeSheetName(name));

    // Add 'Back to Main' hyperlink at the top
    ws.getCell('A1').value = { text: 'Back to Main', hyperlink: `#'${workbook.worksheets[0].name}'!A1` };
    ws.getCell('A1').font = { color: { argb: '0000FF' }, underline: true, bold: true };

    if (!arrayData || !arrayData.length) {
        ws.getCell("A2").value = "No Data";
        return;
    }

    let headers = [];
    let fields = [];

    if (nestedSetting?.nestedHeaders?.length) {
        headers = nestedSetting.nestedHeaders.map(h => h.headerName || h.field);
        fields = nestedSetting.nestedHeaders.map(h => h.field);
    } else {
        fields = Object.keys(arrayData[0]);
        headers = fields;
    }

    // Header row (row 2)
    headers.forEach((h, i) => {
        const cell = ws.getCell(2, i + 1);
        cell.value = h;
        cell.font = { bold: true };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "CCCCFF" } };
        cell.border = {
            top: { style: "thin" },
            left: { style: "thin" },
            bottom: { style: "thin" },
            right: { style: "thin" },
        };
    });

    // Data rows (start from row 3)
    arrayData.forEach((item, r) => {
        fields.forEach((f, c) => {
            const cell = ws.getCell(r + 3, c + 1);
            let val = getNestedValue(item, f);
            cell.value = val;
            cell.border = {
                top: { style: "thin" },
                left: { style: "thin" },
                bottom: { style: "thin" },
                right: { style: "thin" },
            };
        });
    });

    // Autofit column widths
    headers.forEach((h, i) => {
        let max = h.length;
        arrayData.forEach(row => {
            const val = String(getNestedValue(row, fields[i]) ?? "");
            if (val.length > max) max = val.length;
        });
        ws.getColumn(i + 1).width = Math.min(Math.max(max * 1.2, 10), 40);
    });
}


module.exports.exportTableToExcelAsync = async (data, clientId, tableName, tableSettingName = null) => {
    const table = tableSettingName || tableSettingMap[tableName] || tableName;
    if (!table) {
        throw new Error(`No table setting mapping found for ${tableName}`);
    }
    let settingRecord = await prisma.MST_CFG_TableSetting.findFirst({
        where: { tableName: table },
    });

    if (!settingRecord && table !== tableName) {
        settingRecord = await prisma.MST_CFG_TableSetting.findFirst({
            where: { tableName: tableName },
        });
    }

    let selected = (settingRecord?.settings || []).filter(f => !f.hide);
    if (selected.length === 0 && data && data.length > 0) {
        const sampleRow = data[0];
        const keys = Object.keys(sampleRow).filter(k => typeof sampleRow[k] !== 'object' || sampleRow[k] === null);
        selected = keys.map(k => ({ label: k, field: k }));
    }

    if (selected.length === 0) {
        throw new Error(`No table setting found for ${tableName}`);
    }
    const headers = selected.map(f => f.label || f.headerName);
    const keys = selected.map(f => f.field);

    // Convert to 2D array for width calculation
    const records = data.map(row => keys.map(key => getNestedValue(row, key)));

    const workbook = new Excel.Workbook();
    const ws = workbook.addWorksheet(`${tableName}_Master`);

    // Write main headers
    headers.forEach((h, i) => {
        const cell = ws.getCell(1, i + 1);
        cell.value = h;
        cell.font = { bold: true };
        cell.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: "CCCCFF" },
        };
    });

    // Apply column widths
    calculateColumnWidths(headers, records).forEach((w, i) => {
        ws.getColumn(i + 1).width = w;
    });

    // Write rows
    data.forEach((row, i) => {
        keys.forEach((key, col) => {
            const excelCell = ws.getCell(i + 2, col + 1);

            let val = row;
            for (const p of key.split(".")) val = val?.[p];

            const setting = selected[col];
            const isNested = setting?.isNested;
            const isArray = Array.isArray(val);
            const isObject = val && typeof val === "object" && !(val instanceof Date);

            if (isNested || isArray || isObject) {
                const arr = isArray ? val : isObject ? [val] : [];

                if (arr.length === 0) {
                    excelCell.value = "—";
                } else {
                    const sheetName = sanitizeSheetName(`${key}_${i + 1}`);
                    createNestedSheet(workbook, sheetName, arr, setting);
                    excelCell.value = { text: "View Details", hyperlink: `#'${sheetName}'!A1` };
                    excelCell.font = { color: { argb: "0000FF" }, underline: true };
                }
            } else {
                excelCell.value = getNestedValue(row, key);
            }
        });
    });

    // Save file
    return new Promise((resolve, reject) => {
        const folder = path.join("reports", String(clientId), tableName);
        const filename = `${tableName}_${moment().format("YYYYMMDD_HHmmss")}.xlsx`;
        const absPath = path.join(__dirname, "..", "..", "..", "files", folder);

        mkdirp.sync(absPath);

        const filePath = path.join(absPath, filename);

        workbook.xlsx.writeFile(filePath)
            .then(() => resolve({ url: `/files/${folder}/${filename}`.replace(/\\/g, '/'), filename }))
            .catch(err => reject(err));
    });
};

module.exports.exportReportToExcelAsync = async (data, clientId, reportName, manualColumns) => {
    // If manual columns provided, use them; otherwise auto-detect from data
    let headers = [];
    let keys = [];

    if (manualColumns && Array.isArray(manualColumns)) {
        // Manual mode: use provided column definitions
        headers = manualColumns.map(c => c.label);
        keys = manualColumns.map(c => c.key);
    } else {
        // Auto-detect mode: use first object's keys
        if (data.length > 0) {
            keys = Object.keys(data[0]);
            headers = keys.map(k => { 
                return k
                    .replace(/([A-Z])/g, ' $1')  // Add space before capitals
                    .replace(/^./, str => str.toUpperCase())  // Capitalize first letter
                    .trim();  // Remove extra spaces
            });
        }
    }

    const workbook = new Excel.Workbook();
    const ws = workbook.addWorksheet(reportName);

    // Write headers
    headers.forEach((h, i) => {
        const cell = ws.getCell(1, i + 1);
        cell.value = h;
        cell.font = { bold: true };
        cell.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: "CCCCFF" },
        };
        cell.border = {
            top: { style: "thin" },
            left: { style: "thin" },
            bottom: { style: "thin" },
            right: { style: "thin" },
        };
    });

    // Write data rows
    data.forEach((row, i) => {
        keys.forEach((key, col) => {
            const cell = ws.getCell(i + 2, col + 1);
            cell.value = getNestedValue(row, key);
            cell.border = {
                top: { style: "thin" },
                left: { style: "thin" },
                bottom: { style: "thin" },
                right: { style: "thin" },
            };
        });
    });

    // Auto-fit columns
    headers.forEach((h, i) => {
        let max = h.length;
        data.forEach(row => {
            const val = String(getNestedValue(row, keys[i]) ?? "");
            if (val.length > max) max = val.length;
        });
        ws.getColumn(i + 1).width = Math.min(Math.max(max * 1.2, 10), 40);
    });

    // Save file
    return new Promise((resolve, reject) => {
        const folder = path.join("reports", String(clientId), reportName);
        const filename = `${reportName}_${moment().format("YYYYMMDD_HHmmss")}.xlsx`;
        const absPath = path.join(__dirname, "..", "..", "..", "files", folder);

        mkdirp.sync(absPath);

        const filePath = path.join(absPath, filename);

        workbook.xlsx.writeFile(filePath)
            .then(() => {
                let url = `/files/${folder}/${filename}`.replace(/\\/g, '/');
                resolve({ url, filename });
            })
            .catch(err => reject(err));
    });
};
