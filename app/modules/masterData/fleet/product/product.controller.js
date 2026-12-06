'use strict';

const router = require('express').Router();
const { requestHandler } = require('../../../../shared/http/reqHandler');
const authService = require('../../../../auth/auth.service');
const AppError = require('../../../../shared/errors/AppError');
require('./product.delegate');

const {
    fetchAllData,
    fetchById,
    addData,
    updateData,
    softDeleteData,
} = require('../../../../shared/helpers/masterCreator')({ table: 'MST_FLT_Product' });

/**
 * @swagger
 * tags:
 *   - name: Product
 *     description: Product master management APIs
 *
 * components:
 *   schemas:
 *     ProductBase:
 *       type: object
 *       properties:
 *         id:
 *           type: string
 *           format: uuid
 *           example: "3dbcc67e-514e-4247-a2cd-46452458b8d1"
 *         code:
 *           type: string
 *           example: "AU"
 *         name:
 *           type: string
 *           example: "Dhingra Automobiles Pvt Ltd"
 *         description:
 *           type: string
 *           nullable: true
 *           example: "For Tyre Master"
 *         remarks:
 *           type: string
 *           nullable: true
 *           example: "Testing"
 *         companyId:
 *           type: string
 *           nullable: true
 *         clientId:
 *           type: integer
 *           example: 1000
 *         createdAt:
 *           type: string
 *           format: date-time
 *         updateAt:
 *           type: string
 *           format: date-time
 *           nullable: true
 *         createdBy:
 *           type: string
 *           nullable: true
 *         createdById:
 *           type: string
 *           nullable: true
 *         createdByRole:
 *           type: string
 *           nullable: true
 *         updateBy:
 *           type: string
 *           nullable: true
 *
 *     ProductCreate:
 *       type: object
 *       required:
 *         - code
 *         - name
 *       properties:
 *         code:
 *           type: string
 *           example: "AU"
 *           description: Unique product code
 *         name:
 *           type: string
 *           example: "Dhingra Automobiles Pvt Ltd"
 *           description: Product name
 *         description:
 *           type: string
 *           nullable: true
 *           example: "For Tyre Master"
 *           description: Product description
 *         remarks:
 *           type: string
 *           nullable: true
 *           example: "Testing"
 *           description: Product remarks
 *
 *     ProductUpdate:
 *       type: object
 *       properties:
 *         code:
 *           type: string
 *           example: "AU"
 *         name:
 *           type: string
 *           example: "Dhingra Automobiles Pvt Ltd"
 *         description:
 *           type: string
 *           nullable: true
 *           example: "For Tyre Master"
 *         remarks:
 *           type: string
 *           nullable: true
 *           example: "Testing"
 *
 *     ProductResponse:
 *       type: object
 *       properties:
 *         status:
 *           type: string
 *           example: success
 *         message:
 *           type: string
 *           example: Data Create Successfully
 *         data:
 *           $ref: '#/components/schemas/ProductBase'
 *
 *     ProductSearchRequest:
 *       type: object
 *       properties:
 *         page:
 *           type: integer
 *           example: 1
 *         limit:
 *           type: integer
 *           example: 20
 *         search:
 *           type: string
 *           example: ""
 *         filters:
 *           type: object
 *         sortBy:
 *           type: string
 *           example: "createdAt"
 *         sortOrder:
 *           type: string
 *           enum: [asc, desc]
 *           example: "desc"
 *
 * /product/add-product:
 *   post:
 *     summary: Create new product
 *     tags: [Product]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/ProductCreate'
 *     responses:
 *       200:
 *         description: Product created successfully
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ProductResponse'
 *
 * /product/search-product:
 *   post:
 *     summary: Search product master records
 *     tags: [Product]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/ProductSearchRequest'
 *     responses:
 *       200:
 *         description: Products retrieved successfully
 *
 * /product/details-product/{id}:
 *   post:
 *     summary: Get product details by ID (POST)
 *     tags: [Product]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *         description: Product ID
 *     responses:
 *       200:
 *         description: Product details
 *   get:
 *     summary: Get product details by ID (GET)
 *     tags: [Product]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: true
 *         schema:
 *           type: string
 *         description: Product ID
 *     responses:
 *       200:
 *         description: Product details
 *
 * /product/update-product/{id}:
 *   put:
 *     summary: Update product by ID
 *     tags: [Product]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: false
 *         schema:
 *           type: string
 *         description: Product ID (can also be passed in body)
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/ProductUpdate'
 *     responses:
 *       200:
 *         description: Product updated successfully
 *
 * /product/delete-product/{id}:
 *   delete:
 *     summary: Delete product by ID or bulk IDs
 *     tags: [Product]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     parameters:
 *       - name: id
 *         in: path
 *         required: false
 *         schema:
 *           type: string
 *         description: Product ID
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               id:
 *                 type: string
 *               ids:
 *                 type: array
 *                 items:
 *                   type: string
 *     responses:
 *       200:
 *         description: Product deleted successfully
 */

router.all('*', authService.validate);

const scopeProductAccess = (req) => {
    req.body = req.body || {};
    const role = String(req.user?.role || '').trim().toLowerCase();
    const clientId = Number(req.user?.clientId);
    const isSuperAdminOr1001 = role === 'super admin' || role === 'superadmin' || req.user?.isSuperAdmin === true || clientId === 1000 || clientId === 1001;

    if (!isSuperAdminOr1001) {
        req.body.clientId = [req.user.clientId, 1000];
        req.body.companyId = [req.headers['company'] || req.headers['companyid'] || '', ''];
    } else {
        req.user = req.user || {};
        req.user.isSuperAdmin = true;
        if (req.body.filters?.clientId !== undefined) {
            req.body.clientId = req.body.filters.clientId;
        } else {
            delete req.body.clientId;
        }
        if (req.body.filters?.companyId !== undefined) {
            req.body.companyId = req.body.filters.companyId;
        } else {
            req.body.companyId = [];
        }
    }
};

const isSuperAdminUser = (user) => {
    const role = String(user?.role || '').trim().toLowerCase();
    const clientId = Number(user?.clientId);
    return role === 'super admin' || role === 'superadmin' || user?.isSuperAdmin === true || clientId === 1000 || clientId === 1001;
};

router.post('/search-product', (req, res, next) => {
    scopeProductAccess(req);
    return requestHandler(fetchAllData)(req, res, next);
});

router.post('/details-product/:id', (req, res, next) => {
    scopeProductAccess(req);
    return requestHandler(fetchById)(req, res, next);
});

router.post('/add-product', (req, res, next) => {
    if (!isSuperAdminUser(req.user)) {
        return next(AppError.forbidden('Only Super Admin can create product.'));
    }
    req.body = req.body || {};
    req.body.companyId = req.headers['company'] || req.headers['companyid'] || req.body.companyId || null;
    req.body.clientId = 1000;
    delete req.body.nameCode;
    return requestHandler(addData)(req, res, next);
});

router.put('/update-product/:id', (req, res, next) => {
    if (!isSuperAdminUser(req.user)) {
        return next(AppError.forbidden('Only Super Admin can update product.'));
    }
    req.body = req.body || {};
    req.body.companyId = req.headers['company'] || req.headers['companyid'] || req.body.companyId || null;
    req.body.clientId = 1000;
    delete req.body.nameCode;
    return requestHandler(updateData)(req, res, next);
});

router.delete('/delete-product/:id?', (req, res, next) => {
    if (!isSuperAdminUser(req.user)) {
        return next(AppError.forbidden('Only Super Admin can delete product.'));
    }
    return requestHandler(softDeleteData)(req, res, next);
});

module.exports = router;

