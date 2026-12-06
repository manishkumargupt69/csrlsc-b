const trackingRepository = require("./tracking.repository");
const AppError = require('../../../shared/errors/AppError');
const {
    processHistory,
    buildLiveTrackingResponse,
    buildVehicleDetailResponse,
    buildTripTrackingResponse,
} = require("./tracking.mapper");

const trackingService = {};

trackingService.getLive = async ({ clientId, filters = {} }) => {
    const vehicles = await trackingRepository.findLiveVehicles(clientId, filters);
    return buildLiveTrackingResponse(vehicles);
};

trackingService.getVehicleDetail = async ({ clientId, vehicleNumber }) => {
    if (!vehicleNumber) {
        throw AppError.badRequest("Vehicle number is required");
    }

    const vehicle = await trackingRepository.findVehicleCurrentStatus(clientId, vehicleNumber);
    if (!vehicle) {
        throw AppError.notFound("Vehicle not found");
    }

    return buildVehicleDetailResponse(vehicle);
};

trackingService.getHistory = async ({ clientId, vehicleNumber, startDate, endDate }) => {
    if (!vehicleNumber) {
        throw AppError.badRequest("Vehicle number is required");
    }
    if (!startDate) {
        throw AppError.badRequest("Start date is required");
    }
    if (!endDate) {
        throw AppError.badRequest("End date is required");
    }

    const locations = await trackingRepository.findHistory(clientId, vehicleNumber, startDate, endDate);
    if (!locations.length) {
        return { message: "No GPS data found for this range", data: null };
    }

    return { message: "History data", data: processHistory(locations) };
};

trackingService.getTripTracking = async ({ clientId, tripId, startDate, endDate }) => {
    if (!tripId) {
        throw AppError.badRequest("Trip ID is required");
    }

    const trip = await trackingRepository.findTripById(tripId);
    if (!trip) {
        throw AppError.notFound("Trip not found");
    }

    const vehicleNumber = trip.vehicleNumber || trip.vehicle?.vehicleNumber;
    if (!vehicleNumber) {
        throw AppError.notFound("No vehicle linked to this trip");
    }

    const fromDate = startDate ? new Date(startDate) : trip.startDate;
    const toDate = endDate ? new Date(endDate) : trip.endDate || new Date();

    if (!fromDate) {
        throw AppError.badRequest("Trip start date not set, please provide startDate in query");
    }

    const historyData = await trackingService.getHistory({
        clientId,
        vehicleNumber,
        startDate: fromDate,
        endDate: toDate,
    });

    return buildTripTrackingResponse(trip, vehicleNumber, historyData);
};

module.exports = trackingService;

