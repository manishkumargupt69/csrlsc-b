const router = require('express').Router();
const {requestHandler} = require("../../../../shared/http/reqHandler");
const authService = require("../../../../auth/auth.service");

const {
    fetchAllData,
    fetchById,
    addData,
    updateData,
    softDeleteData
} = require("../../../../shared/helpers/masterCreator")({table:'MST_OPS_Stationary'})


/**
 * @swagger
 * components:
 *   schemas:
 *     StationaryBook:
 *       type: object
 *       properties:
 *         id:
 *           type: string
 *           format: uuid
 *         bookName:
 *           type: string
 *         bookTypeId:
 *           type: string
 *           format: uuid
 *         bookForId:
 *           type: string
 *           format: uuid
 *         branchId:
 *           type: string
 *           format: uuid
 *           nullable: true
 *         partyId:
 *           type: string
 *           format: uuid
 *           nullable: true
 *         natureId:
 *           type: string
 *           format: uuid
 *         prefix:
 *           type: string
 *         suffix:
 *           type: string
 *         startNumber:
 *           type: integer
 *         endNumber:
 *           type: integer
 *         startDate:
 *           type: string
 *           format: date-time
 *         endDate:
 *           type: string
 *           format: date-time
 *         statusId:
 *           type: string
 *           format: uuid
 *         createdBy:
 *           type: string
 *         createdAt:
 *           type: string
 *           format: date-time
 *         updatedBy:
 *           type: string
 *           nullable: true
 *         updatedAt:
 *           type: string
 *           format: date-time
 *           nullable: true
 *       example:
 *         id: "d3a6a1b1-6c7d-4b9f-b3a1-8a4e3c2f9a0d"
 *         bookName: "Customer Bill Book - Branch 101"
 *         bookTypeId: "40a4c31a-5cf4-4efc-bc41-50184672b34f"
 *         bookForId: "24469629-76b8-4461-a9ca-08fd3ac7abf3"
 *         branchId: "5cbf4b3b-d1e6-43fb-8bf7-dd4882f99cdc"
 *         partyId: null
 *         natureId: "518629fa-c762-472a-aae8-a52d8d2b163f"
 *         prefix: "BR101"
 *         suffix: "CB"
 *         startNumber: 1
 *         endNumber: 100
 *         startDate: "2025-01-01T00:00:00.000Z"
 *         endDate: "2025-12-31T00:00:00.000Z"
 *         statusId: "bb7bd2db-9cad-43ce-bae8-8de262da3945"
 *
 *     StationaryBookCreate:
 *       type: object
 *       properties:
 *         bookName:
 *           type: string
 *         bookTypeId:
 *           type: string
 *         bookForId:
 *           type: string
 *         branchId:
 *           type: string
 *           nullable: true
 *         partyId:
 *           type: string
 *           nullable: true
 *         natureId:
 *           type: string
 *         prefix:
 *           type: string
 *         suffix:
 *           type: string
 *         startNumber:
 *           type: integer
 *         endNumber:
 *           type: integer
 *         startDate:
 *           type: string
 *           format: date-time
 *         endDate:
 *           type: string
 *           format: date-time
 *         statusId:
 *           type: string
 *       example:
 *         bookName: "Customer Bill Book - Branch 101"
 *         bookTypeId: "40a4c31a-5cf4-4efc-bc41-50184672b34f"
 *         bookForId: "24469629-76b8-4461-a9ca-08fd3ac7abf3"
 *         branchId: "5cbf4b3b-d1e6-43fb-8bf7-dd4882f99cdc"
 *         partyId: null
 *         natureId: "518629fa-c762-472a-aae8-a52d8d2b163f"
 *         prefix: "BR101"
 *         suffix: "CB"
 *         startNumber: 1
 *         endNumber: 100
 *         startDate: "2025-01-01T00:00:00.000Z"
 *         endDate: "2025-12-31T00:00:00.000Z"
 *         statusId: "bb7bd2db-9cad-43ce-bae8-8de262da3945"
 *
 *     StationaryBookUpdate:
 *       type: object
 *       properties:
 *         bookName:
 *           type: string
 *         bookTypeId:
 *           type: string
 *         bookForId:
 *           type: string
 *         branchId:
 *           type: string
 *           nullable: true
 *         partyId:
 *           type: string
 *           nullable: true
 *         natureId:
 *           type: string
 *         prefix:
 *           type: string
 *         suffix:
 *           type: string
 *         startNumber:
 *           type: integer
 *         endNumber:
 *           type: integer
 *         startDate:
 *           type: string
 *           format: date-time
 *         endDate:
 *           type: string
 *           format: date-time
 *         statusId:
 *           type: string
 *       example:
 *         bookName: "Customer Bill Book - Branch 101"
 *         bookTypeId: "40a4c31a-5cf4-4efc-bc41-50184672b34f"
 *         bookForId: "24469629-76b8-4461-a9ca-08fd3ac7abf3"
 *         branchId: "5cbf4b3b-d1e6-43fb-8bf7-dd4882f99cdc"
 *         partyId: null
 *         natureId: "518629fa-c762-472a-aae8-a52d8d2b163f"
 *         prefix: "BR101"
 *         suffix: "CB"
 *         startNumber: 1
 *         endNumber: 100
 *         startDate: "2025-01-01T00:00:00.000Z"
 *         endDate: "2025-12-31T00:00:00.000Z"
 *         statusId: "bb7bd2db-9cad-43ce-bae8-8de262da3945"
 */

/**
 * @swagger
 * tags:
 *   - name: Stationary
 *     description: Stationary management APIs
 */

/**
 * @swagger
 * paths:
 *   /stationary/search-stationary:
 *     post:
 *       summary: Get all stationary books
 *       tags: [Stationary]
 *       security:
 *         - TokenAuth: []
 *         - CompanyHeader: []
 *         - RoleHeader: []
 *         - BranchHeader: []
 *       requestBody:
 *         required: true
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 page:
 *                   type: integer
 *                   example: 1
 *                 limit:
 *                   type: integer
 *                   example: 50
 *                 sortBy:
 *                   type: string
 *                   example: createdAt
 *                 sortOrder:
 *                   type: string
 *                   enum: [asc, desc]
 *                   example: desc
 *                 search:
 *                   type: object
 *                   additionalProperties: true
 *                   example:
 *                     bookName: "Customer Bill Book"
 *                 filters:
 *                   type: object
 *                   additionalProperties: true
 *                   example:
 *                     bookStatus: "Issued"
 *                     startDate: ["2025-01-01", "2025-12-31"]
 *       responses:
 *         200:
 *           description: List of stationary books
 *           content:
 *             application/json:
 *               schema:
 *                 type: object
 *                 properties:
 *                   status:
 *                     type: string
 *                     example: success
 *                   data:
 *                     type: array
 *                     items:
 *                       $ref: '#/components/schemas/StationaryBook'
 *
 *   /stationary/details-stationary/{id}:
 *     post:
 *       summary: Get stationary book by ID
 *       tags: [Stationary]
 *       security:
 *         - TokenAuth: []
 *         - CompanyHeader: []
 *         - RoleHeader: []
 *         - BranchHeader: []
 *       parameters:
 *         - name: id
 *           in: path
 *           required: true
 *           description: Stationary Book ID
 *           schema:
 *             type: string
 *       requestBody:
 *         required: false
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 select:
 *                   type: object
 *                   additionalProperties: true
 *                   example:
 *                     id: true
 *                     bookName: true
 *       responses:
 *         200:
 *           description: Stationary book details
 *           content:
 *             application/json:
 *               schema:
 *                 type: object
 *                 properties:
 *                   status:
 *                     type: string
 *                     example: success
 *                   data:
 *                     $ref: '#/components/schemas/StationaryBook'
 *
 *   /stationary/add-stationary:
 *     post:
 *       summary: Add a new stationary book
 *       tags: [Stationary]
 *       security:
 *         - TokenAuth: []
 *         - CompanyHeader: []
 *         - RoleHeader: []
 *         - BranchHeader: []
 *       requestBody:
 *         required: true
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StationaryBookCreate'
 *       responses:
 *         201:
 *           description: Stationary book created successfully
 *           content:
 *             application/json:
 *               schema:
 *                 type: object
 *                 properties:
 *                   status:
 *                     type: string
 *                     example: success
 *                   data:
 *                     $ref: '#/components/schemas/StationaryBook'
 *
 *   /stationary/update-stationary/{id}:
 *     put:
 *       summary: Update stationary book by ID
 *       tags: [Stationary]
 *       security:
 *         - TokenAuth: []
 *         - CompanyHeader: []
 *         - RoleHeader: []
 *         - BranchHeader: []
 *       parameters:
 *         - name: id
 *           in: path
 *           required: true
 *           description: Stationary Book ID
 *           schema:
 *             type: string
 *       requestBody:
 *         required: true
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/StationaryBookUpdate'
 *       responses:
 *         200:
 *           description: Stationary book updated successfully
 *           content:
 *             application/json:
 *               schema:
 *                 type: object
 *                 properties:
 *                   status:
 *                     type: string
 *                     example: success
 *                   data:
 *                     $ref: '#/components/schemas/StationaryBook'
 *
 *   /stationary/delete-stationary/{id}:
 *     delete:
 *       summary: Soft delete stationary book by ID
 *       tags: [Stationary]
 *       security:
 *         - TokenAuth: []
 *         - CompanyHeader: []
 *         - RoleHeader: []
 *         - BranchHeader: []
 *       parameters:
 *         - name: id
 *           in: path
 *           required: false
 *           description: Stationary Book ID. Optional for single delete via path; for bulk delete send ids in request body.
 *           schema:
 *             type: string
 *       requestBody:
 *         required: false
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 id:
 *                   type: string
 *                   description: Single record ID. Optional when id is passed in path.
 *                 ids:
 *                   type: array
 *                   description: Multiple record IDs for bulk soft delete.
 *                   items:
 *                     type: string
 *               example:
 *                 ids:
 *                   - "uuid-1"
 *                   - "uuid-2"
 *       responses:
 *         200:
 *           description: Stationary book deleted successfully
 *           content:
 *             application/json:
 *               schema:
 *                 type: object
 *                 properties:
 *                   status:
 *                     type: string
 *                     example: success
 *                   message:
 *                     type: string
 *                     example: Stationary book deleted
 */

router.all('*',authService.validate);

router.post('/search-stationary' ,  (req, res, next) => {
    req.body.clientId = req.user.clientId;
    return requestHandler(fetchAllData)(req, res, next);
});

router.post('/details-stationary/:id' , requestHandler(fetchById));
router.post('/add-stationary', requestHandler(addData));
router.put('/update-stationary/:id',requestHandler(updateData));
router.delete('/delete-stationary/:id?',requestHandler(softDeleteData));

module.exports = router;

