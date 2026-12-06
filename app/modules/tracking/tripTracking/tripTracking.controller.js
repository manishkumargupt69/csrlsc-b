const router = require("express").Router();
const { requestHandler } = require("../../../shared/http/reqHandler");
const authService = require("../../../auth/auth.service");
const tripTrackingService = require("./tripTracking.service");

/**
 * @swagger
 * components:
 *   schemas:
 *     TripTracking:
 *       type: object
 *       properties:
 *         id:
 *           type: string
 *           format: uuid
 *           description: Unique identifier for trip tracking record
 *           example: "b6b4c9b7-f77e-4a17-b9d7-4a89fc8b734d"
 *         tripId:
 *           type: string
 *           format: uuid
 *           description: Trip ID associated with the tracking record
 *         tripNumber:
 *           type: string
 *           description: Trip number associated with the tracking
 *           example: "TRIP-2025-001"
 *         status:
 *           type: string
 *           description: Current trip tracking status
 *           example: "Released"
 *         source:
 *           type: string
 *         destination:
 *           type: string
 *         currentLocation:
 *           type: string
 *         remarks:
 *           type: string
 *           nullable: true
 *         createdBy:
 *           type: string
 *         createdAt:
 *           type: string
 *           format: date-time
 *     TripTrackingTimelineResponse:
 *       type: object
 *       properties:
 *         basicInfo:
 *           type: object
 *           properties:
 *             tripNumber:
 *               type: string
 *             vehicleNumber:
 *               type: string
 *             driverName:
 *               type: string
 *             totalWeight:
 *               type: string
 *             packageCount:
 *               type: string
 *             totalCns:
 *               type: string
 *             fcaNumbers:
 *               type: array
 *               items:
 *                 type: string
 *             bookingNumbers:
 *               type: array
 *               items:
 *                 type: string
 *             cnNumbers:
 *               type: array
 *               items:
 *                 type: string
 *             routeInfo:
 *               type: string
 *         milestoneEvents:
 *           type: array
 *           items:
 *             type: object
 *             properties:
 *               status:
 *                 type: string
 *               timeStamp:
 *                 type: string
 *                 format: date-time
 *
 * tags:
 *   - name: TripTracking
 *     description: Trip Tracking management APIs
 *
 * /tripTracking/search-tripTracking:
 *   post:
 *     summary: Get Trip tracking timeline
 *     description: Returns trip tracking timeline by trip number, scoped to the authenticated user's client context.
 *     tags: [TripTracking]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     responses:
 *       200:
 *         description: Trip tracking list fetched successfully
 *
 * /tripTracking/details-tripTracking/{id}:
 *   post:
 *     summary: Get Trip Tracking details by ID
 *     description: This endpoint uses POST in the current API design and applies client scoping from the authenticated user.
 *     tags: [TripTracking]
 *     security:
 *       - TokenAuth: []
 *       - CompanyHeader: []
 *       - RoleHeader: []
 *       - BranchHeader: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [tripNumber]
 *             properties:
 *               tripNumber:
 *                 type: string
 *                 example: "TRIP-2025-001"
 *     responses:
 *       200:
 *         description: Trip tracking timeline details retrieved successfully
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/TripTrackingTimelineResponse'
 */

router.all("*", authService.validate);

router.post("/search-tripTracking", requestHandler(async (req) => {
    const companyId = req.user.role !== "Super Admin" ? req.headers.company : req.body?.companyId;
    const clientId = req.user.role !== "Super Admin" ? req.user.clientId : req.body?.clientId;

    return tripTrackingService.getTripTrackingDetails({
        tripNumber: req.body?.tripNumber,
        clientId,
        companyId,
    });
}));

module.exports = router;
