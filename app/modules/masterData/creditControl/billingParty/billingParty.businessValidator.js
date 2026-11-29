'use strict';

const commonUtil = require('../../../../shared/helpers/commonUtil');

const BillingPartyPrefix = 'BP';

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

async function buildBillingPartyBusinessCache(rows, context, db) {
    const clientId = context.clientId;
    const companyId = context.companyId;
    const dataRows = rows || [];
    console.log(dataRows);

    const names = collectKeys(dataRows, 'name');
    const customerNameCodes = collectKeys(dataRows, 'customer');

    if (!names.length) {
        return { existingNames: new Set() };
    }

    const where = {
deleted: false,
    ...(clientId === 1000
        ? { clientId }
        : { clientId: { in: [clientId, 1000] } }),

    ...(companyId
        ? { companyId: { in: [companyId, ""] } }
        : {}),
        name: { in: names }
    };

    const existingRecords = await db.MST_CC_BillingParty.findMany({
        where,
        select: { id: true, name: true, code: true }
    });

    const customerRecords = await db.MST_CC_Customer.findMany({
    where: {
        deleted: false,
        ...(clientId === 1000
            ? { clientId }
            : { clientId: { in: [clientId, 1000] } }),

        ...(companyId
            ? { companyId: { in: [companyId, ""] } }
            : {}),

        nameCode: {
            in: customerNameCodes
        }
    },
    select: {
        id: true,
        code: true,
        nameCode: true
    }
});

    const existingNames = new Set();

const customerByName = new Map();

customerRecords.forEach(customer => {
    customerByName.set(
        normalizeKey(customer.nameCode),
        {
            id: customer.id,
            code: customer.code
        }
    );
});

    existingRecords.forEach((record) => {
        const normName = normalizeKey(record.name);
        if (normName) existingNames.add(normName);
    });
// console.log(customerRecords);
// console.log([...customerByName.keys()]);
    return {existingNames,customerByName};
}

function validateBillingPartyBusinessPayload(data, context, cache, options = {}) {
    const errors = [];
    const payload = { ...data };

    if (!isBlank(payload.customer)) {
        const matchedCustomer = cache.customerByName.get(
            normalizeKey(payload.customer)
        );

        if (!matchedCustomer) {
            errors.push(
                `Customer "${payload.customer}" does not exist in the system`
            );
        } else {
            payload.customerCode = matchedCustomer.code;
            payload.customerId = matchedCustomer.id;
        }
    }

    const normName = normalizeKey(payload.name);

    if (normName && options.checkDuplicate !== false && cache?.existingNames?.has(normName)) {
        errors.push(`Billing Party name "${payload.name}" already exists in the system`);
    }

    return { errors, payload };
}

async function validateBillingPartyBusinessRows(rows, context, db, options = {}) {
    if (!rows?.length) return [];

    const cache = await buildBillingPartyBusinessCache(rows, context, db);

    const seenNames = new Set();
    const duplicatedNames = new Set();

    rows.forEach((row) => {
        const data = row.data || {};
        const normName = normalizeKey(data.name);

        if (normName) {
            if (seenNames.has(normName)) duplicatedNames.add(normName);
            seenNames.add(normName);
        }
    });

    let generatedCount = 0;

    const validatedRows = [];

    for (const row of rows) {
        const data = row.data || {};

        const result = validateBillingPartyBusinessPayload(data, context, cache, {
            ...options,
            throwOnError: false
        });

        const normName = normalizeKey(data.name);

        if (normName && duplicatedNames.has(normName)) {
            result.errors.push(`Billing Party name "${data.name}" is duplicated within this upload file`);
        }

        // Auto-generate code (not an upload column) for rows that pass validation.
        if (!result.errors.length && isBlank(result.payload.code) && options.autoGenerateCode !== false) {
            generatedCount += 1;
            const baseCode = await commonUtil.autoGenerateCode(
                'MST_CC_BillingParty',
                BillingPartyPrefix,
                'code',
                context.clientId,
                context.companyId
            );
            result.payload.code = generatedCount > 1 ? `${baseCode}-${generatedCount}` : baseCode;
            result.payload.nameCode = `${result.payload.name} (${result.payload.code})`;
        }

        validatedRows.push({
            rowIndex: row.rowIndex,
            errors: result.errors,
            proceedData: result.errors.length ? null : result.payload
        });
    }

    console.log("validated Rows");
    console.log(validatedRows.filter((item) => item.errors.length || item.proceedData));
    return validatedRows.filter((item) => item.errors.length || item.proceedData);
}

module.exports = {
    validateBillingPartyBusinessRows
};