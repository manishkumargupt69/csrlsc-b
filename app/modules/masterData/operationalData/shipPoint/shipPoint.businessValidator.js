'use strict';

const commonUtil = require('../../../../shared/helpers/commonUtil');

const ShipPointPrefix = 'SHIP';

function isBlank(value) {
    return value === undefined || value === null || String(value).trim() === '';
}

async function validateShipPointBusinessRows(rows, context, db, options = {}) {
    if (!rows?.length) return [];
    const results = [];

    const clientId = context?.clientId;
    const companyId = context?.companyId;

    const clientWhere = clientId === 1000
        ? { clientId }
        : { clientId: { in: [clientId, 1000] } };

    for (const row of rows) {
        const data = row.data || {};
        const payload = { ...data };
        const errors = [];

        // Normalize Geofencing enum
        if (payload.Geofencing) {
            const geoStatus = String(payload.Geofencing).trim().toUpperCase();
            if (['YES', 'NO', 'NOT_REQUIRED'].includes(geoStatus)) {
                payload.Geofencing = geoStatus;
            } else {
                delete payload.Geofencing;
            }
        } else {
            payload.Geofencing = null;
        }

        // Check Type
        const typeStr = String(payload.type || '').trim().toLowerCase();
        const isConsignorConsignee = typeStr === 'consignor-consignee' || typeStr === 'consignor consignee';

        if (isConsignorConsignee) {
            // 1. Validate Consignee Type (OWN or DEALER)
            const rawConsigneeType = String(payload.consigneeType || '').trim().toUpperCase();
            if (!rawConsigneeType) {
                errors.push('Consignee Type is required when Type is Consignor-Consignee (must be OWN or DEALER)');
            } else if (!['OWN', 'DEALER'].includes(rawConsigneeType)) {
                errors.push(`Invalid Consignee Type "${payload.consigneeType}". Allowed values are OWN or DEALER`);
            } else {
                payload.consigneeType = rawConsigneeType;
            }

            // 2. Validate Customer
            if (!payload.customerId && isBlank(payload.customer)) {
                errors.push('Customer is required when Type is Consignor-Consignee');
            } else if (!payload.customerId && !isBlank(payload.customer)) {
                const cust = await db.MST_CC_Customer.findFirst({
                    where: {
                        deleted: false,
                        OR: [
                            { nameCode: { equals: String(payload.customer).trim(), mode: 'insensitive' } },
                            { code: { equals: String(payload.customer).trim(), mode: 'insensitive' } },
                            { name: { equals: String(payload.customer).trim(), mode: 'insensitive' } }
                        ],
                        ...clientWhere,
                        companyId
                    },
                    select: { id: true, name: true, code: true }
                });

                if (!cust) {
                    errors.push(`Customer "${payload.customer}" not found in system`);
                } else {
                    payload.customerId = cust.id;
                    payload.customerName = cust.name;
                }
            } else if (payload.customerId && !payload.customerName) {
                const cust = await db.MST_CC_Customer.findUnique({
                    where: { id: payload.customerId },
                    select: { name: true, code: true }
                });
                if (cust) {
                    payload.customerName = cust.name;
                }
            }

            // 3. Handle Dealer Name
            if (payload.consigneeType === 'DEALER') {
                payload.dealerName = isBlank(payload.dealerName) ? null : String(payload.dealerName).trim();
            } else {
                payload.dealerName = null;
            }

            // 4. Generate Name for Consignor-Consignee
            const baseTypePart = payload.consigneeType === 'DEALER'
                ? (payload.dealerName || 'DEALER')
                : 'OWN';
            const customerPart = payload.customerName || payload.customer || '';
            const nameParts = [baseTypePart, customerPart, payload.city, payload.postalCode]
                .filter((part) => !isBlank(part));

            payload.name = nameParts.join(' - ');
        } else {
            // Standard / Other types (e.g. Branch) - reset conditional fields
            payload.consigneeType = null;
            payload.dealerName = null;
            payload.customerId = null;
            payload.customerName = null;

            const nameParts = [payload.additionalName, payload.city, payload.postalCode]
                .filter((part) => !isBlank(part));

            payload.name = nameParts.join(' - ');
        }

        if (isBlank(payload.name)) {
            errors.push('Name could not be generated — required name fields are missing');
        } else if (options.checkDuplicate !== false) {
            const existing = await db.MST_OPS_ShipPoint.findFirst({
                where: {
                    deleted: false,
                    name: payload.name,
                    ...clientWhere,
                    companyId
                }
            });

            if (existing) {
                errors.push(`Shippoint name already exists in the system`);
            }
        }

        const isAutoCodeFalse = payload.autoCodeGenerated === false ||
            String(payload.autoCodeGenerated).trim().toLowerCase() === 'false' ||
            String(payload.autoCodeGenerated).trim().toLowerCase() === 'no';

        if (isAutoCodeFalse) {
            if (!isConsignorConsignee) {
                errors.push('Manual code is only allowed when Type is Consignor-Consignee');
            } else {
                const manualCode = payload.code || payload.shipPointCode;
                if (isBlank(manualCode)) {
                    errors.push('code is required when autoCodeGenerated is false');
                } else {
                    payload.code = String(manualCode).trim();
                    payload.autoCodeGenerated = false;

                    if (options.checkDuplicate !== false) {
                        const existingCode = await db.MST_OPS_ShipPoint.findFirst({
                            where: {
                                deleted: false,
                                code: payload.code,
                                ...clientWhere,
                                companyId
                            }
                        });

                        if (existingCode) {
                            errors.push(`ShipPoint with code '${payload.code}' already exists`);
                        }
                    }

                    payload.nameCode = `${payload.name} (${payload.code})`;
                }
            }
        } else if (!errors.length && options.autoGenerateCode !== false) {
            payload.code = await commonUtil.autoGenerateCode(
                'MST_OPS_ShipPoint',
                ShipPointPrefix,
                'code',
                clientId,
                companyId,
            );
            payload.autoCodeGenerated = true;
            payload.nameCode = `${payload.name} (${payload.code})`;
        }

        results.push({
            rowIndex: row.rowIndex,
            errors,
            proceedData: errors.length ? null : payload
        });
    }
    return results;
}

module.exports = {
    validateShipPointBusinessRows
};