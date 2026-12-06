'use strict';

function isBlank(value) {
    return value === undefined || value === null || value === '';
}

function normalizeKey(value) {
    return isBlank(value) ? null : String(value).trim().toUpperCase();
}

function collectKeys(rows, field) {
    return Array.from(new Set(
        (rows || [])
            .map((row) => row?.data ? row.data[field] : row[field])
            .filter((value) => !isBlank(value))
            .map((v) => String(v).trim())
    ));
}

async function buildCustomerGroupBusinessCache(rows, context, db) {
    const clientId = context.clientId;
    const companyId = context.companyId;
    const dataRows = rows || [];

    const groupNames = collectKeys(dataRows, 'customerGroup');

    if (!groupNames.length) {
        return { existingGroups: new Set() };
    }

    const where = {
        deleted: false,
        ...(clientId ? { clientId } : {}),
        ...(companyId ? { companyId } : {}),
        customerGroup: { in: groupNames }
    };

    const existingRecords = await db.MST_CC_Customer_Group.findMany({
        where,
        select: { id: true, customerGroup: true }
    });

    const existingGroups = new Set();
    existingRecords.forEach((record) => {
        const normGroup = normalizeKey(record.customerGroup);
        if (normGroup) existingGroups.add(normGroup);
    });

    return { existingGroups };
}

function validateCustomerGroupBusinessPayload(data, context, cache, options = {}) {
    const errors = [];
    const payload = { ...data };

    const normGroup = normalizeKey(payload.customerGroup);

    if (!normGroup) {
        errors.push('Customer group is required');
    } else if (options.checkDuplicate !== false && cache?.existingGroups?.has(normGroup)) {
        errors.push(`Customer group "${payload.customerGroup}" already exists in the system`);
    }

    return { errors, payload };
}

async function validateCustomerGroupBusinessRows(rows, context, db, options = {}) {
    if (!rows?.length) return [];

    const cache = await buildCustomerGroupBusinessCache(rows, context, db);
    const seenGroups = new Set();
    const duplicatedGroups = new Set();

    rows.forEach((row) => {
        const data = row.data || {};
        const normGroup = normalizeKey(data.customerGroup);

        if (normGroup) {
            if (seenGroups.has(normGroup)) duplicatedGroups.add(normGroup);
            seenGroups.add(normGroup);
        }
    });

    return rows.map((row) => {
        const data = row.data || {};
        const result = validateCustomerGroupBusinessPayload(data, context, cache, {
            ...options,
            throwOnError: false
        });

        const normGroup = normalizeKey(data.customerGroup);

        if (normGroup && duplicatedGroups.has(normGroup)) {
            result.errors.push(`Customer group "${data.customerGroup}" is duplicated within this upload file`);
        }

        return {
            rowIndex: row.rowIndex,
            errors: result.errors,
            proceedData: result.errors.length ? null : result.payload
        };
    }).filter((item) => item.errors.length || item.proceedData);
}

const AppError = require('../../../../shared/errors/AppError');

async function prepareCustomerGroupBusinessPayload(data, context, db, options = {}) {
    const cache = options.cache || await buildCustomerGroupBusinessCache([{ data }], context, db);
    const result = validateCustomerGroupBusinessPayload(data, context, cache, options);

    if (result.errors.length && options.throwOnError !== false) {
        throw AppError.badRequest(result.errors.join('; '));
    }

    return result;
}

module.exports = {
    normalizeKey,
    buildCustomerGroupBusinessCache,
    validateCustomerGroupBusinessPayload,
    prepareCustomerGroupBusinessPayload,
    validateCustomerGroupBusinessRows
};
