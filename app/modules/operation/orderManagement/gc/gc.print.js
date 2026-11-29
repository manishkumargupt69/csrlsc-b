const prisma = require('../../../../shared/prisma/prisma');
const AppError = require('../../../../shared/errors/AppError');
const { renderPrint } = require('../../../../shared/print/templateEngine');

const fetchGcForPrint = (id, clientId, isSuperAdmin) =>
    prisma.OM_CN_Header.findFirst({
        where: {
            id,
            ...(!isSuperAdmin ? { clientId } : {})
        },
        include: {
            gcType:         { select: { codeValue: true } },
            bookingBranch:  { select: { branchName: true } },
            deliveryBranch: { select: { branchName: true } },
            Charge:         true,
            company: {
                select: {
                    name: true, address1: true,
                    phone: true, panNo: true,
                    gstDetail: { select: { gstNo: true }, take: 1 },
                },
            },
        },
    });

const fmt = (n) => Number(n || 0).toFixed(2);

const mapGcToTemplate = (gc) => {
    const charges      = gc.Charge || [];
    const grossFreight = charges.reduce((s, c) => s + (c.chargeValue || 0), 0);
    const totalTax     = charges.reduce((s, c) => s + (c.taxValue    || 0), 0);
    const totalAmount  = charges.reduce((s, c) => s + (c.totalAmount || 0), 0);

    return {
        bills: [{
            consigner: {
                name:    gc.consignorName    || '',
                address: gc.consignorAddress || '',
                phone:   gc.consignorMobile  || '',
                email:   gc.consignorEmail   || '',
            },
            consignee: {
                name:    gc.consigneeName    || '',
                address: gc.consigneeAddress || '',
                phone:   gc.consigneeMobile  || '',
                email:   gc.consigneeEmail   || '',
            },
            gcNo:        gc.gcNumber || '',
            paymentType: '',
            pickupDate:  gc.pickupDateTime
                ? new Date(gc.pickupDateTime).toLocaleDateString('en-IN', {
                      day: '2-digit', month: 'short', year: 'numeric',
                  })
                : '',
            gcType:    gc.gcType?.codeValue || '',
            createdBy: gc.createdBy || '',
            shipment: {
                fromCity:      gc.bookingBranch?.branchName  || '',
                toCity:        gc.deliveryBranch?.branchName || '',
                actualWeight:  fmt(gc.totalWeight),
                km:            gc.totalDistance  || '',
                totalPackages: gc.totalPackages  || '',
                declaredValue: '',
            },
            freight: {
                grossFreight: fmt(grossFreight),
                cgst:         fmt(totalTax / 2),
                sgst:         fmt(totalTax / 2),
                igst:         fmt(totalTax),
                total:        fmt(totalAmount),
            },
        }],
        company: {
            name:                 gc.company?.name     || '',
            companyType:          '',
            tagline:              '',
            taglineHighlight:     '',
            hindiTagline:         '',
            phone:                gc.company?.phone    || '',
            website:              '',
            logo:                 gc.company?.logo     || null,
            gstin:                gc.company?.gstDetail?.[0]?.gstNo || '',
            cen:                  '',
            ibaCode:              '',
            bookingOfficeAddress: gc.company?.address1 || '',
            deliveryOfficeAddress:'',
            pan:                  gc.company?.panNo    || '',
            roadAct:              '',
            registrationNo:       '',
            validFrom:            '',
            validTo:              '',
        },
        packingRows: [
            { col1: 'Wooden Boxes',     col2: 'Foam Sheet'     },
            { col1: 'Corrugated Sheet', col2: 'Stretch Film'   },
            { col1: 'Bubble Wrap',      col2: 'Plastic Covers' },
            { col1: 'Cartons',          col2: 'Taping'         },
            { col1: 'Blankets',         col2: 'Ropes'          },
            { col1: 'L-Angles',         col2: 'Labels'         },
        ],
        demurrage: {
            title:       'DEMURRAGE',
            description: 'Consignee shall take delivery within 24 hours of arrival at destination. Demurrage charges will apply thereafter.',
        },
        notice: {
            title:       'NOTICE',
            description: 'This consignment note is subject to terms and conditions of carriage. Goods not to be delivered without this note.',
        },
        section: {
            limitedLiability: { checked: false, title: 'Section 10', description: 'Limited Liability' },
            insuredRisk:      { checked: false, title: 'Section 11', description: 'Insured Risk'      },
        },
        footer: {
            payBeforeDelivery:   'PAY BEFORE DELIVERY',
            authorizedSignatory: 'Authorized Signatory',
            gstNote:             '*GST applicable as per government norms.',
        },
    };
};

const printGc = async (req) => {
    const { id } = req.params;
    const isSuperAdmin = req.user.role === 'Super Admin';

    const gc = await fetchGcForPrint(id, req.user.clientId, isSuperAdmin);
    if (!gc) throw AppError.notFound('GC not found');

    return renderPrint('gc', mapGcToTemplate(gc));
};

module.exports = { printGc };
