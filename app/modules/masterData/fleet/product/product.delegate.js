'use strict';

const crypto = require('crypto');
const prisma = require('../../../../shared/prisma/prisma');

function extractClientIds(clientIdCond) {
    if (!clientIdCond) return null;
    if (Array.isArray(clientIdCond)) return clientIdCond;
    if (typeof clientIdCond === 'object' && Array.isArray(clientIdCond.in)) return clientIdCond.in;
    return null;
}

function createProductModelDelegate(db) {
    return {
        async create({ data }) {
            const id = data.id || crypto.randomUUID();
            const keys = Object.keys(data).filter(k => k !== 'id');
            const allKeys = ['id', ...keys];
            const cols = allKeys.map(k => `"${k}"`).join(', ');
            const placeholders = allKeys.map((_, i) => `$${i + 1}`).join(', ');
            const values = [id, ...keys.map(k => data[k])];

            const sql = `INSERT INTO "MST_FLT_Product" (${cols}) VALUES (${placeholders}) RETURNING *`;
            const rows = await db.$queryRawUnsafe(sql, ...values);
            return rows[0];
        },
        async findFirst({ where = {} }) {
            const whereClauses = [];
            const values = [];
            let idx = 1;

            if (where.id) {
                whereClauses.push(`"id" = $${idx++}`);
                values.push(where.id);
            }
            if (where.deleted !== undefined) {
                whereClauses.push(`"deleted" = $${idx++}`);
                values.push(where.deleted);
            }
            if (where.code) {
                whereClauses.push(`"code" = $${idx++}`);
                values.push(where.code);
            }
            if (where.clientId) {
                const clientIds = extractClientIds(where.clientId);
                if (clientIds) {
                    const placeholders = clientIds.map(v => {
                        values.push(v);
                        return `$${idx++}`;
                    }).join(', ');
                    whereClauses.push(`"clientId" IN (${placeholders})`);
                } else {
                    whereClauses.push(`"clientId" = $${idx++}`);
                    values.push(where.clientId);
                }
            }

            const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(' AND ')}` : '';
            const rows = await db.$queryRawUnsafe(`SELECT * FROM "MST_FLT_Product" ${whereSql} LIMIT 1`, ...values);
            return rows[0] || null;
        },
        async findUnique({ where = {} }) {
            return this.findFirst({ where });
        },
        async count({ where = {} }) {
            const whereClauses = [];
            const values = [];
            let idx = 1;
            if (where.deleted !== undefined) {
                whereClauses.push(`"deleted" = $${idx++}`);
                values.push(where.deleted);
            }
            if (where.clientId) {
                const clientIds = extractClientIds(where.clientId);
                if (clientIds) {
                    const placeholders = clientIds.map(v => {
                        values.push(v);
                        return `$${idx++}`;
                    }).join(', ');
                    whereClauses.push(`"clientId" IN (${placeholders})`);
                } else {
                    whereClauses.push(`"clientId" = $${idx++}`);
                    values.push(where.clientId);
                }
            }
            const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(' AND ')}` : '';
            const res = await db.$queryRawUnsafe(`SELECT COUNT(*)::int as count FROM "MST_FLT_Product" ${whereSql}`, ...values);
            return res[0]?.count || 0;
        },
        async findMany({ where = {}, skip = 0, take = 20, orderBy = {} }) {
            const whereClauses = [];
            const values = [];
            let idx = 1;
            if (where.deleted !== undefined) {
                whereClauses.push(`"deleted" = $${idx++}`);
                values.push(where.deleted);
            }
            if (where.clientId) {
                const clientIds = extractClientIds(where.clientId);
                if (clientIds) {
                    const placeholders = clientIds.map(v => {
                        values.push(v);
                        return `$${idx++}`;
                    }).join(', ');
                    whereClauses.push(`"clientId" IN (${placeholders})`);
                } else {
                    whereClauses.push(`"clientId" = $${idx++}`);
                    values.push(where.clientId);
                }
            }

            const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(' AND ')}` : '';
            const limitSql = `LIMIT $${idx++} OFFSET $${idx++}`;
            values.push(take, skip);

            const rows = await db.$queryRawUnsafe(`SELECT * FROM "MST_FLT_Product" ${whereSql} ORDER BY "createdAt" DESC ${limitSql}`, ...values);
            return rows;
        },
        async update({ where, data }) {
            const setClauses = [];
            const values = [];
            let idx = 1;

            for (const key of Object.keys(data)) {
                setClauses.push(`"${key}" = $${idx++}`);
                values.push(data[key]);
            }
            values.push(where.id);

            const sql = `UPDATE "MST_FLT_Product" SET ${setClauses.join(', ')} WHERE "id" = $${idx} RETURNING *`;
            const rows = await db.$queryRawUnsafe(sql, ...values);
            return rows[0];
        },
        async updateMany({ where, data }) {
            let idx = 1;
            const values = [];
            const setClauses = [];
            for (const key of Object.keys(data)) {
                setClauses.push(`"${key}" = $${idx++}`);
                values.push(data[key]);
            }

            const whereClauses = [];
            if (where.id) {
                if (typeof where.id === 'object' && where.id.in) {
                    const placeholders = where.id.in.map(v => {
                        values.push(v);
                        return `$${idx++}`;
                    }).join(', ');
                    whereClauses.push(`"id" IN (${placeholders})`);
                } else {
                    whereClauses.push(`"id" = $${idx++}`);
                    values.push(where.id);
                }
            }

            const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(' AND ')}` : '';
            const sql = `UPDATE "MST_FLT_Product" SET ${setClauses.join(', ')} ${whereSql}`;
            const count = await db.$executeRawUnsafe(sql, ...values);
            return { count };
        }
    };
}

if (!prisma.MST_FLT_Product) {
    const delegate = createProductModelDelegate(prisma);
    prisma.MST_FLT_Product = delegate;
    prisma.mST_FLT_Product = delegate;
}

module.exports = { createProductModelDelegate };
