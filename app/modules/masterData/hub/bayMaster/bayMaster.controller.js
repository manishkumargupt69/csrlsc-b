const router = require('express').Router();
const {requestHandler} = require("../../../../shared/http/reqHandler");
const authService = require("../../../../auth/auth.service");
const bayMasterService = require("./bayMaster.service");

const { fetchAllData, fetchById, softDeleteData } = require("../../../../shared/helpers/masterCreator")({table:'MST_HUB_BayMaster_Header'})

/**
 * @swagger
 * components:
 *   schemas:
 *     BayMasterDetailCreate:
 *       type: object
 *       required:
 *         - bayCode
 *         - row
 *         - column
 *         - height
 *         - locationName
 *         - capacityVolume
 *       properties:
 *         bayCode:
 *           type: string
 *           description: Unique code for the bay
 *         row:
 *           type: string
 *           description: Row of the bay
 *         column:
 *           type: integer
 *           description: Column of the bay
 *         height:
 *           type: integer
 *           description: Height of the bay
 *         locationName:
 *           type: string
 *           description: Combined location name (row-column-height)
 *         capacityVolume:
 *           type: number
 *           format: float
 *           description: Volume capacity of the bay
 *       example:
 *         bayCode: "BAY-A-3-2"
 *         row: "A"
 *         column: 3
 *         height: 2
 *         locationName: "A-3-2"
 *         capacityVolume: 0
 *
 *     BayMasterCreate:
 *       type: object
 *       required:
 *         - rowFrom
 *         - rowTo
 *         - columnFrom
 *         - columnTo
 *         - heightFrom
 *         - heightTo
 *         - branchId
 *         - BayMasterDetail
 *       properties:
 *         rowFrom:
 *           type: string
 *         rowTo:
 *           type: string
 *         columnFrom:
 *           type: integer
 *         columnTo:
 *           type: integer
 *         heightFrom:
 *           type: integer
 *         heightTo:
 *           type: integer
 *         branchId:
 *           type: string
 *           format: uuid
 *           description: Branch ID this bay belongs to
 *         BayMasterDetail:
 *           type: array
 *           items:
 *             $ref: '#/components/schemas/BayMasterDetailCreate'
 *       example:
 *         rowFrom: "A"
 *         rowTo: "E"
 *         columnFrom: 1
 *         columnTo: 10
 *         heightFrom: 1
 *         heightTo: 5
 *         branchId: "f52bce82-1512-434a-afd8-9ddb850b8e84"
 *         BayMasterDetail:
 *           - bayCode: "BAY-A-3-2"
 *             row: "A"
 *             column: 3
 *             height: 2
 *             locationName: "A-3-2"
 *             capacityVolume: 0
 *
 *     BayMasterUpdate:
 *       allOf:
 *         - $ref: '#/components/schemas/BayMasterCreate'
 *         - type: object
 *           required:
 *             - id
 *           properties:
 *             id:
 *               type: string
 *               format: uuid
 *               description: BayMaster ID (required for update)
 *
 * tags:
 *   - name: BayMaster
 *     description: BayMaster management APIs
 *
 * paths:
 *   /bayMaster/search-bayMaster:
 *     post:
 *       summary: Get all BayMaster records
 *       tags: [BayMaster]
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
 *                   additionalProperties:
 *                     type: string
 *                   example:
 *                     bayCode: "BAY-A1"
 *                 filters:
 *                   type: object
 *                   additionalProperties: true
 *                   example:
 *                     branchId: "f1e3a1c4-2d6a-48c3-9c8a-25f0bcb7a9e2"
 *                     bayLocationStatusId: "c6e6d91d-019e-49e7-b315-0b7e2b125b7b"
 *       responses:
 *         200:
 *           description: List of BayMaster records
 *           content:
 *             application/json:
 *               schema:
 *                 type: array
 *                 items:
 *                   $ref: '#/components/schemas/BayMasterResponse'
 *
 *   /bayMaster/details-bayMaster/{id}:
 *     post:
 *       summary: Get BayMaster by ID
 *       tags: [BayMaster]
 *       security:
 *         - TokenAuth: []
 *         - CompanyHeader: []
 *         - RoleHeader: []
 *         - BranchHeader: []
 *       parameters:
 *         - name: id
 *           in: path
 *           required: true
 *           description: BayMaster ID
 *           schema:
 *             type: string
 *       responses:
 *         200:
 *           description: BayMaster details
 *           content:
 *             application/json:
 *               schema:
 *                 $ref: '#/components/schemas/BayMasterResponse'
 *
 *   /bayMaster/add-bayMaster:
 *     post:
 *       summary: Create a new BayMaster
 *       tags: [BayMaster]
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
 *               $ref: '#/components/schemas/BayMasterCreate'
 *       responses:
 *         201:
 *           description: BayMaster created successfully
 *           content:
 *             application/json:
 *               schema:
 *                 $ref: '#/components/schemas/BayMasterCreate'
 *
 *   /bayMaster/update-bayMaster/{id}:
 *     put:
 *       summary: Update an existing BayMaster
 *       tags: [BayMaster]
 *       security:
 *         - TokenAuth: []
 *         - CompanyHeader: []
 *         - RoleHeader: []
 *         - BranchHeader: []
 *       parameters:
 *         - name: id
 *           in: path
 *           required: true
 *           schema:
 *             type: string
 *             format: uuid
 *           description: BayMaster ID
 *       requestBody:
 *         required: true
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/BayMasterUpdate'
 *       responses:
 *         200:
 *           description: BayMaster updated successfully
 *           content:
 *             application/json:
 *               schema:
 *                 $ref: '#/components/schemas/BayMasterUpdate'
 */

router.all('*',authService.validate);

router.post('/search-bayMaster' , (req, res, next) => {
    req.body.clientId = req.user.clientId;
    return requestHandler(fetchAllData)(req, res, next);
});


router.post('/details-bayMaster/:id' , requestHandler(fetchById));

router.post('/add-bayMaster', requestHandler(async (req, res) => {
    const {body} = req;
    body.createdBy = req.user.name;
    body.createdByRole = req.user.role;
    body.clientId = req.user.clientId;
    body.createdById = req.user.id;
    return bayMasterService.addBayMaster(body)
}));

router.put('/update-bayMaster/:id',requestHandler(async (req, res) => {
    const {id} = req.params;
    const {body} = req;
    body.updateAt = new Date();
    body.updateBy = req.user.id;
    return bayMasterService.updateBayMaster(body,id)
}));

router.delete('/delete-bayMaster/:id?',requestHandler(softDeleteData));


module.exports = router;

