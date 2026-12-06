const AppError = require('../errors/AppError');
const ReportExcelService = require('./reportExcelService');
const ReportCsvService = require('./csvService');
const ReportPdfService = require('./pdfService');
const logger = require('../logging/winstonLogger')('[ReportDownloadService]');

const REPORT_CONFIG = {
    excel: {
        exporter: async ({ data, req, table }) => ReportExcelService.exportTableToExcelAsync(data, req.user.clientId.toString(), table, req.body?.tableName),
        successMessage: 'Report Generated Successfully',
        failureMessage: 'Failed to generate Excel file',
    },
    csv: {
        exporter: async ({ data, req, table }) => ReportCsvService.exportTableToCSV(data, req.user.clientId.toString(), table, req.body?.tableName),
        successMessage: 'CSV Report Generated Successfully',
        failureMessage: 'Failed to generate CSV file',
    },
    pdf: {
        exporter: async ({ data, req, table }) => {
            const clientId = req.user?.clientId || req.body?.clientId || 0;
            const userName = req.user?.name || 'System';
            return ReportPdfService.exportTableToPdfAsync(data, clientId, table, userName, req.body?.tableName);
        },
        successMessage: 'PDF file generated successfully',
        failureMessage: 'Failed to generate PDF file',
    },
};

const exportTableReport = async ({ format, data, req, table }) => {
    const config = REPORT_CONFIG[format];
    if (!config) {
        throw AppError.badRequest(`Unsupported report format: ${format}`);
    }

    try {
        const result = await config.exporter({ data, req, table });
        if (!result?.url) {
            throw AppError.internal(`${config.failureMessage}: Missing URL in the result.`);
        }

        return {
            message: config.successMessage,
            data: { url: result.url },
        };
    } catch (error) {
        logger.error(`${config.failureMessage}: ${error.message}`);
        throw AppError.internal(config.failureMessage, {
            responseBody: {
                status: 'error',
                message: config.failureMessage,
                data: { error: error.message },
            },
        });
    }
};

module.exports = {
    exportTableReport,
};


