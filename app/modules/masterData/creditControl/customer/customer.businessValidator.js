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

async function buildCustomerBusinessCache(rows, context, db) {
    const clientId = context.clientId;
    const companyId = context.companyId;
    const dataRows = rows || [];

    const names = collectKeys(dataRows, 'name');
    const codes = collectKeys(dataRows, 'code');

    if (!names.length && !codes.length) {
        return { existingNames: new Set(), existingCodes: new Set() };
    }

    const OR = [];
    if (names.length) OR.push({ name: { in: names } });
    if (codes.length) OR.push({ code: { in: codes } });

    const where = {
    deleted: false,
    ...(clientId === 1000
        ? { clientId }
        : { clientId: { in: [clientId, 1000] } }),

    ...(companyId
        ? { companyId: { in: [companyId, ""] } }
        : {}),
};

    const existingRecords = await db.MST_CC_Customer.findMany({
        where,
        select: { id: true, name: true, code: true }
    });

    const existingNames = new Set();
    const existingCodes = new Set();

    existingRecords.forEach((record) => {
        const normName = normalizeKey(record.name);
        const normCode = normalizeKey(record.code);
        if (normName) existingNames.add(normName);
        if (normCode) existingCodes.add(normCode);
    });

    return { existingNames, existingCodes };
}

function validateCustomerBusinessPayload(data, context, cache, options = {}) {
    const errors = [];
    const payload = { ...data };

    const normName = normalizeKey(payload.name);
    const normCode = normalizeKey(payload.code);

    if (!normName) {
        errors.push('Customer name is required');
    } else if (options.checkDuplicate !== false && cache?.existingNames?.has(normName)) {
        errors.push(`Customer name "${payload.name}" already exists in the system`);
    }

    if (!normCode) {
        errors.push('Customer code is required');
    } else if (options.checkDuplicate !== false && cache?.existingCodes?.has(normCode)) {
        errors.push(`Customer code "${payload.code}" already exists in the system`);
    }

    if (payload.name && payload.code) {
        payload.nameCode = `${payload.name} (${payload.code})`;
    }

    return { errors, payload };
}

async function validateCustomerBusinessRows(rows, context, db, options = {}) {
    if (!rows?.length) return [];
    
    const cache = await buildCustomerBusinessCache(rows, context, db);
    const seenNames = new Set();
    const duplicatedNames = new Set();
    const seenCodes = new Set();
    const duplicatedCodes = new Set();

    rows.forEach((row) => {
        const data = row.data || {};
        const normName = normalizeKey(data.name);
        const normCode = normalizeKey(data.code);

        if (normName) {
            if (seenNames.has(normName)) duplicatedNames.add(normName);
            seenNames.add(normName);
        }
        if (normCode) {
            if (seenCodes.has(normCode)) duplicatedCodes.add(normCode);
            seenCodes.add(normCode);
        }
    });

    return rows.map((row) => {
        const data = row.data || {};
        const result = validateCustomerBusinessPayload(data, context, cache, {
            ...options,
            throwOnError: false
        });

        const normName = normalizeKey(data.name);
        const normCode = normalizeKey(data.code);

        if (normName && duplicatedNames.has(normName)) {
            result.errors.push(`Customer name "${data.name}" is duplicated within this upload file`);
        }
        if (normCode && duplicatedCodes.has(normCode)) {
            result.errors.push(`Customer code "${data.code}" is duplicated within this upload file`);
        }

        return {
            rowIndex: row.rowIndex,
            errors: result.errors,
            proceedData: result.errors.length ? null : result.payload
        };
    }).filter((item) => item.errors.length || item.proceedData);
}

module.exports = {
    validateCustomerBusinessRows
};
