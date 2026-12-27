import assert from 'assert';
import {
  buildRevenueCommandProofDemos,
  buildRevenueIntakeProof,
  classifyRevenueIntake,
  scoreRevenueIntake
} from '../lib/revenue-command-intake.ts';
import { validateRevenueAgentCoverage } from '../lib/revenue-command-agents.ts';

const coverage = validateRevenueAgentCoverage();
assert.equal(coverage.ok, true);
assert.equal(coverage.oneAgentPerTask, true);

const dispatch = buildRevenueIntakeProof({
  source: 'test_dispatch',
  fullName: 'Dispatch Test',
  company: 'Already Here LLC',
  email: 'dispatch@example.invalid',
  title: 'Urgent same-day dispatch revenue opportunity by noon $500',
  body: 'Network smart hands dispatch with same-day revenue target.',
  location: 'Phoenix, AZ',
  serviceType: 'Technical field operations',
  requestedWindow: 'today by noon',
  estimatedValueCents: 50000,
  submittedAt: '2026-06-18T12:00:00.000Z'
});
assert.equal(dispatch.ok, true);
assert.equal(dispatch.lane, 'Dispatch');
assert.equal(dispatch.priority, 'P0');
assert.equal(dispatch.persistedExternally, false);
assert.ok(dispatch.assignedAgentId.startsWith('agent_'));
assert.ok(dispatch.databaseReadyWrites.length >= 10);
assert.ok(dispatch.databaseReadyWrites.some((write) => write.table === 'leads'));
assert.ok(dispatch.databaseReadyWrites.some((write) => write.table === 'opportunities'));
assert.ok(dispatch.databaseReadyWrites.some((write) => write.table === 'dispatches'));
assert.ok(dispatch.databaseReadyWrites.some((write) => write.table === 'proof_of_work'));
assert.ok(dispatch.databaseReadyWrites.some((write) => write.table === 'ai_actions'));

const autoworksLane = classifyRevenueIntake({
  source: 'test_autoworks',
  fullName: 'Vehicle Test',
  company: 'Already Here AutoWorks',
  email: 'auto@example.invalid',
  title: 'No-start gas light-duty vehicle diagnostic',
  body: 'Battery, starter, and alternator diagnostic.',
  serviceType: 'AutoWorks diagnostic'
});
assert.equal(autoworksLane, 'AutoWorks');

const autoworks = buildRevenueIntakeProof({
  source: 'test_autoworks',
  fullName: 'Vehicle Test',
  company: 'Already Here AutoWorks',
  email: 'auto@example.invalid',
  title: 'No-start gas light-duty vehicle diagnostic',
  body: 'Battery, starter, and alternator diagnostic.',
  serviceType: 'AutoWorks diagnostic',
  submittedAt: '2026-06-18T12:00:00.000Z'
});
assert.ok(autoworks.databaseReadyWrites.some((write) => write.table === 'vehicles'));

const hauling = buildRevenueIntakeProof({
  source: 'test_hauling',
  fullName: 'Hauling Test',
  company: 'Storage Facility',
  email: 'haul@example.invalid',
  title: 'Storage cleanout haul route stack',
  body: 'Trailer pickup and route-fit scoring.',
  serviceType: 'Hauling cleanout',
  submittedAt: '2026-06-18T12:00:00.000Z'
});
assert.equal(hauling.lane, 'Hauling');
assert.ok(hauling.databaseReadyWrites.some((write) => write.table === 'hauling_jobs'));

const procurement = buildRevenueIntakeProof({
  source: 'test_procurement',
  fullName: 'Procurement Test',
  company: 'Vendor Target',
  email: 'proc@example.invalid',
  title: 'RFQ vendor portal review',
  body: 'Procurement target with owner approval required.',
  serviceType: 'RFQ target',
  submittedAt: '2026-06-18T12:00:00.000Z'
});
assert.equal(procurement.lane, 'Procurement');
assert.ok(procurement.databaseReadyWrites.some((write) => write.table === 'procurement_targets'));

const product = buildRevenueIntakeProof({
  source: 'test_product',
  fullName: 'Product Test',
  company: 'Digital Product Lane',
  email: 'product@example.invalid',
  title: 'Digital download product proof',
  body: 'Product and affiliate proof lane.',
  serviceType: 'Digital product proof',
  submittedAt: '2026-06-18T12:00:00.000Z'
});
assert.equal(product.lane, 'Product / Affiliate');
assert.ok(product.databaseReadyWrites.some((write) => write.table === 'products'));


const generatedIdentifierWithBid = buildRevenueIntakeProof({
  source: 'website_dispatch_form',
  fullName: 'Recovery Test',
  company: 'Test',
  email: 'recovery@example.invalid',
  title: '[AH-01BIDXXXXXXXXXXXXXXXXXXXXX] Smart Hands — Phoenix',
  body: 'Isolated recovery verification.',
  serviceType: 'Smart Hands',
  submittedAt: '2026-06-18T12:00:00.000Z'
});
assert.equal(generatedIdentifierWithBid.lane, 'Dispatch', 'letters inside generated identifiers must not trigger procurement keyword routing');

const lexicalBid = classifyRevenueIntake({
  source: 'test_procurement',
  fullName: 'Procurement Test',
  company: 'Vendor Target',
  email: 'proc@example.invalid',
  title: 'Bid review',
  body: 'Review this bid before submission.',
  serviceType: 'Procurement review'
});
assert.equal(lexicalBid, 'Procurement', 'a real standalone bid mention still routes to procurement');


const onsiteVendorCoordination = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'Vendor Coordination Test',
  company: 'Client Site',
  email: 'onsite@example.invalid',
  title: 'Onsite smart hands vendor coordination',
  body: 'Need a field technician at the client site to coordinate network equipment with the ISP vendor.',
  serviceType: 'Smart Hands'
});
assert.equal(onsiteVendorCoordination, 'Dispatch', 'a vendor mention must not outrank explicit onsite dispatch work');

const pluralPrinterRouting = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'Printer Routing Test',
  company: 'Client Site',
  email: 'printer@example.invalid',
  title: 'Help with printers',
  body: 'The printers need a better path.',
  serviceType: ''
});
assert.equal(pluralPrinterRouting, 'Dispatch', 'plural printer language must still route as dispatch work');


const upsBatteryItRequest = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'UPS Test',
  company: 'Client Site',
  email: 'ups@example.invalid',
  title: 'Replace UPS batteries onsite',
  body: 'Two UPS batteries are failing in the network closet.',
  serviceType: 'Network / server / infrastructure'
});
assert.equal(upsBatteryItRequest, 'Dispatch', 'selected IT infrastructure service must outweigh battery terminology for UPS work');

const downedPortalItRequest = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'Portal Test',
  company: 'Client Site',
  email: 'portal-down@example.invalid',
  title: 'Customer portal is down',
  body: 'Staff cannot reach the customer portal; investigate the managed network and server.',
  serviceType: 'Managed IT / recurring support'
});
assert.equal(downedPortalItRequest, 'Dispatch', 'selected managed IT service must outweigh portal terminology for a downed customer portal');

const vendorSetupPaperwork = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'Vendor Setup Test',
  company: 'Client Site',
  email: 'vendor-setup@example.invalid',
  title: 'Vendor setup paperwork',
  body: 'Please complete our vendor setup paperwork for approval review.',
  serviceType: 'Not sure — route for me'
});
assert.equal(vendorSetupPaperwork, 'Procurement', 'vendor setup paperwork must create a procurement review target when no operational service is selected');


const onsiteVendorVisit = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'Vendor Visit Test',
  company: 'Client Site',
  email: 'vendor-visit@example.invalid',
  title: 'Send someone onsite to meet our ISP vendor',
  body: 'Need a person onsite to meet the ISP vendor and confirm the equipment handoff.',
  serviceType: 'Not sure — route for me'
});
assert.equal(onsiteVendorVisit, 'Dispatch', 'an onsite vendor visit must remain dispatch work even when it mentions a vendor');

const technicalRfq = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'RFQ Test',
  company: 'Retail Client',
  email: 'rfq@example.invalid',
  title: 'RFQ for retail network rollout',
  body: 'Please review this RFQ for a retail network rollout project.',
  serviceType: 'Not sure — route for me'
});
assert.equal(technicalRfq, 'Procurement', 'an explicit RFQ must remain procurement even when the project is technical');


const unselectedUpsBatteryRequest = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'Unselected UPS Test',
  company: 'Client Site',
  email: 'unselected-ups@example.invalid',
  title: 'Replace UPS batteries',
  body: 'The UPS batteries are failing and need replacement.',
  serviceType: 'Not sure — route for me'
});
assert.equal(unselectedUpsBatteryRequest, 'Dispatch', 'UPS power equipment must not become automotive work merely because it mentions batteries');

const productPickup = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'Pickup Test',
  company: 'Storage Client',
  email: 'pickup@example.invalid',
  title: 'Pickup products',
  body: 'Need someone to pick up products from the office.',
  serviceType: 'Not sure — route for me'
});
assert.equal(productPickup, 'Hauling', 'physical pickup and haul-out language must not become a draft product lane');


const printerRepairPickup = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'Printer Pickup Test',
  company: 'Client Site',
  email: 'printer-pickup@example.invalid',
  title: 'Pick up printer for repair',
  body: 'Pick up the printer, diagnose it and return it after repair.',
  serviceType: 'Not sure — route for me'
});
assert.equal(printerRepairPickup, 'Dispatch', 'pickup language must not outrank explicit printer repair work');


const jumpStartRequest = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'Jump Start Test',
  company: 'Driver',
  email: 'jump@example.invalid',
  title: 'Need a jump start',
  body: 'My battery is dead and I need a jump start.',
  serviceType: 'Not sure — route for me'
});
assert.equal(jumpStartRequest, 'AutoWorks', 'jump-start language must route dead-vehicle battery requests to AutoWorks');


const onsiteJumpStartRequest = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'Onsite Jump Test',
  company: 'Driver',
  email: 'onsite-jump@example.invalid',
  title: 'Jump start onsite',
  body: 'My battery is dead and I need a jump start onsite.',
  serviceType: 'Not sure — route for me'
});
assert.equal(onsiteJumpStartRequest, 'AutoWorks', 'onsite dispatch language must not outrank a dead-battery jump-start request');

const engineJumpStartRequest = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'Engine Jump Test',
  company: 'Driver',
  email: 'engine-jump@example.invalid',
  title: 'Jump-start engine',
  body: 'Please jump-start the engine. The battery is dead.',
  serviceType: 'Not sure — route for me'
});
assert.equal(engineJumpStartRequest, 'AutoWorks', 'engine jump-start objects must route to AutoWorks when battery context follows');


const generatorJumpStartRequest = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'Generator Jump Test',
  company: 'Facility',
  email: 'generator-jump@example.invalid',
  title: 'Jump-start backup generator',
  body: 'Please jump-start the backup generator engine.',
  serviceType: 'Not sure — route for me'
});
assert.equal(generatorJumpStartRequest, 'AI lead capture', 'stationary generator engines must not create vehicle records');

const badgeReaderJumpStartRequest = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'Badge Reader Jump Test',
  company: 'Facility',
  email: 'badge-jump@example.invalid',
  title: 'Need a jump start',
  body: 'Onsite badge-reader restart for the access-control panel.',
  serviceType: 'Not sure — route for me'
});
assert.equal(badgeReaderJumpStartRequest, 'Dispatch', 'IT equipment context must reject metaphorical jump-start requests as automotive work');

const metaphoricalJumpStartRequest = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'Network Rollout Test',
  company: 'Retail Group',
  email: 'network-jump@example.invalid',
  title: 'Jump-start network rollout',
  body: 'We need help jump-starting a wireless network rollout across two offices.',
  serviceType: 'Not sure — route for me'
});
assert.equal(metaphoricalJumpStartRequest, 'Dispatch', 'metaphorical jump-start language without vehicle context must remain Dispatch');

const plainJumpStartRequest = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'Plain Jump Start Test',
  company: 'Driver',
  email: 'plain-jump@example.invalid',
  title: 'Need a jump start',
  body: 'I need a jump start today.',
  serviceType: 'Not sure — route for me'
});
assert.equal(plainJumpStartRequest, 'AutoWorks', 'a standalone jump-start request implies automotive service');

const multilineBatteryJumpStartRequest = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'Battery Line Test',
  company: 'Driver',
  email: 'battery-line@example.invalid',
  title: 'Dead battery',
  body: 'My battery is dead.\nI need a jump start today.',
  serviceType: 'Not sure — route for me'
});
assert.equal(multilineBatteryJumpStartRequest, 'AutoWorks', 'dead-battery context on a preceding line must route jump-start requests to AutoWorks');


for (const [name, title, body, expected] of [
  ['onsite junk cleanout', 'Onsite junk cleanout', 'Need an onsite junk cleanout this week.', 'Hauling'],
  ['digital download project', 'Digital download project', 'Need help with a digital download project.', 'Product / Affiliate']
]) {
  const lane = classifyRevenueIntake({
    source: 'website_dispatch_form',
    fullName: `${name} Test`,
    company: 'Routing Test',
    email: 'routing@example.invalid',
    title,
    body,
    serviceType: 'Not sure — route for me'
  });
  assert.equal(lane, expected, `${name} must outrank generic onsite/project dispatch words`);
}

const upsNetworkJumpStartRequest = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'UPS Network Test',
  company: 'Retail Group',
  email: 'ups-network@example.invalid',
  title: 'Replace UPS battery',
  body: 'Replace the UPS battery and jumpstart the network rollout.',
  serviceType: 'Not sure — route for me'
});
assert.equal(upsNetworkJumpStartRequest, 'Dispatch', 'UPS battery work and network-rollout jumpstart language must remain Dispatch');

for (const [name, title, body] of [
  ['POS upgrade', 'POS upgrade project', 'Need a jump start on our POS upgrade project.'],
  ['database migration', 'Database migration', 'Need onsite help to jump-start the database engine migration.'],
  ['charging system', 'Jump-start needed', 'Jump-start the dead battery and check the charging system.']
]) {
  const lane = classifyRevenueIntake({
    source: 'website_dispatch_form',
    fullName: `${name} Test`,
    company: 'Context Test',
    email: 'context@example.invalid',
    title,
    body,
    serviceType: 'Not sure — route for me'
  });
  assert.equal(lane, name === 'charging system' ? 'AutoWorks' : 'Dispatch', `${name} must route by domain context`);
}



const truckBrakeTrailerRepair = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'Truck Brake Test',
  company: 'Driver',
  email: 'truck-brake@example.invalid',
  title: 'Truck brake repair',
  body: 'The truck needs brake repairs. I use it for towing a trailer.',
  serviceType: 'Not sure — route for me'
});
assert.equal(truckBrakeTrailerRepair, 'AutoWorks', 'trailer mentions must not turn vehicle brake repair into hauling work');

const scannerChargingSystemRepair = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'Scanner Charging Test',
  company: 'Retail Client',
  email: 'scanner-charging@example.invalid',
  title: 'Scanner charging-system repair',
  body: 'Need charging-system repairs for handheld barcode scanners.',
  serviceType: 'Not sure — route for me'
});
assert.equal(scannerChargingSystemRepair, 'Dispatch', 'electronics charging-system repairs must not become automotive work without vehicle context');


const obdAlternatorRepair = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'OBD Alternator Test',
  company: 'Driver',
  email: 'obd-alternator@example.invalid',
  title: 'Alternator repair',
  body: 'Please repair the alternator. I have an OBD scanner report.',
  serviceType: 'Not sure — route for me'
});
assert.equal(obdAlternatorRepair, 'AutoWorks', 'OBD scanner reports must reinforce rather than obscure automotive repair intent');


for (const [name, title, body, expected] of [
  ['handheld scanner charging fault', 'Handheld scanner charging-system repair', 'Need charging-system repairs for handheld scanners.', 'Dispatch'],
  ['plain scanner fault', 'Scanner fault', 'The scanner faults during checkout and needs repair.', 'Dispatch'],
  ['UPS jump-start fault', 'Need a jump start', 'The UPS has a dead battery and needs a jump start.', 'Dispatch'],
  ['utility trailer move', 'Move utility trailer', 'Need someone to move a utility trailer across the lot.', 'Hauling'],
  ['badge reader parking landmark', 'Need a jump start', 'My car is parked by the badge reader in the garage.', 'AutoWorks'],
  ['badge reader standalone landmark', 'Need a jump start', 'I am parked next to the badge reader and need a jump start today.', 'AutoWorks'],
  ['server room parking landmark', 'Need a jump start', 'My car is parked outside the server room.', 'AutoWorks'],
  ['handheld scanner diagnostic tool', 'Alternator diagnostic', 'Diagnose the alternator using a handheld scanner.', 'AutoWorks'],
  ['tow utility trailer', 'Tow utility trailer', 'Need someone to tow a utility trailer today.', 'Hauling']
]) {
  const lane = classifyRevenueIntake({
    source: 'website_dispatch_form',
    fullName: `${name} Test`,
    company: 'Routing Test',
    email: 'routing-review@example.invalid',
    title,
    body,
    serviceType: 'Not sure — route for me'
  });
  assert.equal(lane, expected, `${name} must route by the object receiving service rather than incidental nouns`);
}


for (const [name, title, body, expected] of [
  ['UPS Store landmark', 'Need a jump start', 'I am at the UPS Store. My battery is dead.', 'AutoWorks'],
  ['badge reader not working', 'Badge reader is not working', 'Please repair it.', 'Dispatch'],
  ['access control stopped working', 'Access control system stopped working', 'Please send help.', 'Dispatch'],
  ['POS system service target', 'Need a jump start', 'The POS system is down and needs a restart.', 'Dispatch'],
  ['working badge reader mention', 'Badge reader is working', 'No service is needed today.', 'AI lead capture']
]) {
  const lane = classifyRevenueIntake({
    source: 'website_dispatch_form',
    fullName: `${name} Test`,
    company: 'Routing Test',
    email: 'target-routing@example.invalid',
    title,
    body,
    serviceType: 'Not sure — route for me'
  });
  assert.equal(lane, expected, `${name} must distinguish equipment service targets from landmarks and brands`);
}


for (const [name, title, body, expected] of [
  ['server room dead-battery landmark', 'Need a jump start', 'My battery is dead. I am onsite by the server room.', 'AutoWorks'],
  ['old printer haul away', 'Haul away old printer', "Haul away a retail store's old printer.", 'Hauling'],
  ['separate network deployment', 'Need a jump start', 'We are deploying a new network for the office next week.', 'Dispatch']
]) {
  const lane = classifyRevenueIntake({
    source: 'website_dispatch_form',
    fullName: `${name} Test`,
    company: 'Routing Test',
    email: 'service-action@example.invalid',
    title,
    body,
    serviceType: 'Not sure — route for me'
  });
  assert.equal(lane, expected, `${name} must prioritize the requested service action over incidental location or equipment nouns`);
}


const governmentProductPortal = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'Government Product Portal Test',
  company: 'Vendor Target',
  email: 'government-products@example.invalid',
  title: 'Register products on government purchasing portal',
  body: 'Please help register our products on the government purchasing portal.',
  serviceType: 'Not sure — route for me'
});
assert.equal(governmentProductPortal, 'Procurement', 'government purchasing portal registrations must create procurement targets rather than product drafts');


const governmentOfficeNetworkOutage = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'Government Network Test',
  company: 'Government Office',
  email: 'government-network@example.invalid',
  title: 'Government office network outage',
  body: 'The network is down and our normal repair vendor is unavailable.',
  serviceType: 'Not sure — route for me'
});
assert.equal(governmentOfficeNetworkOutage, 'Dispatch', 'a government office repair-vendor mention must not become purchasing intent');


for (const [name, title, body, expected] of [
  ['database dump restore', 'Onsite database restore', 'Restore the database dump on the onsite server.', 'Dispatch'],
  ['debris dump run', 'Need a dump run', 'Need a dump run for construction debris.', 'Hauling'],
  ['dump truck repair', 'Dump truck repair', 'The dump truck needs repair.', 'AutoWorks'],
  ['server rack disposal', 'Dispose of server racks', 'Please dump server racks and old equipment.', 'Hauling'],
  ['dump truck debris removal', 'Need a dump truck', 'Need a dump truck to remove debris.', 'Hauling'],
  ['server crash dump analysis', 'Analyze server crash dump', 'Analyze the crash dump from our server.', 'Dispatch'],
  ['dump truck load power repair', 'Dump truck loses power', 'The dump truck loses power under load and needs repair.', 'AutoWorks'],
  ['dump truck delivery', 'Need a dump truck delivery', 'Need a dump truck to deliver a load of gravel.', 'Hauling'],
  ['dump truck repair before delivery', 'Dump truck repair', 'The dump truck needs repair before an upcoming delivery.', 'AutoWorks'],
  ['dump truck debris service delivery', 'Dump truck delivery', 'Need a dump truck to deliver debris removal service.', 'Hauling']
]) {
  const lane = classifyRevenueIntake({
    source: 'website_dispatch_form',
    fullName: `${name} Test`,
    company: 'Routing Test',
    email: 'dump-routing@example.invalid',
    title,
    body,
    serviceType: 'Not sure — route for me'
  });
  assert.equal(lane, expected, `${name} must distinguish data exports from disposal hauling`);
}


for (const [name, title, expected] of [
  ['badge reader shorthand fault', 'Badge reader not working', 'Dispatch'],
  ['plural access control panels down', 'Access control panels are down', 'Dispatch']
]) {
  const lane = classifyRevenueIntake({
    source: 'website_dispatch_form',
    fullName: `${name} Test`,
    company: 'Facility',
    email: 'access-routing@example.invalid',
    title,
    body: 'Please send help.',
    serviceType: 'Not sure — route for me'
  });
  assert.equal(lane, expected, `${name} must create dispatch work`);
}


const governmentVendorPortalProducts = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'Government Vendor Portal Test',
  company: 'Vendor Target',
  email: 'government-vendor-portal@example.invalid',
  title: 'List products on government vendor portal',
  body: 'Please help us list our products on the government vendor portal.',
  serviceType: 'Not sure — route for me'
});
assert.equal(governmentVendorPortalProducts, 'Procurement', 'government vendor portal product enrollment must create a procurement target');


for (const [name, title, body, expected] of [
  ['government vendor portal outage', 'Government vendor portal outage', 'The government vendor portal is down; please repair network access.', 'Dispatch'],
  ['government application portal outage', 'Government application portal outage', 'The government application portal is down and staff cannot work.', 'Dispatch']
]) {
  const lane = classifyRevenueIntake({
    source: 'website_dispatch_form',
    fullName: `${name} Test`,
    company: 'Government Office',
    email: 'government-outage@example.invalid',
    title,
    body,
    serviceType: 'Not sure — route for me'
  });
  assert.equal(lane, expected, `${name} must remain operational dispatch work rather than procurement`);
}


const governmentSellerPortalApplication = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'Government Seller Application Test',
  company: 'Seller',
  email: 'government-seller@example.invalid',
  title: 'Apply through government portal',
  body: 'Please help us apply through the government portal to sell our products.',
  serviceType: 'Not sure — route for me'
});
assert.equal(governmentSellerPortalApplication, 'Procurement', 'government seller portal applications must create procurement targets');


const onsiteTruckFuelSystemRepair = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'Truck Fuel System Test',
  company: 'Driver',
  email: 'truck-fuel-system@example.invalid',
  title: 'Onsite truck repair',
  body: 'The truck fuel system is down and needs repair onsite.',
  serviceType: 'Not sure — route for me'
});
assert.equal(onsiteTruckFuelSystemRepair, 'AutoWorks', 'mechanical fuel-system failures must not be treated as digital outages');


for (const [name, title, body, expected] of [
  ['government permit portal outage', 'Government portal outage', 'Users cannot apply for permits because the government portal is down.', 'Dispatch'],
  ['point-of-sale outage', 'Point-of-sale system is down', 'The point-of-sale system is down and checkout is stopped.', 'Dispatch']
]) {
  const lane = classifyRevenueIntake({
    source: 'website_dispatch_form',
    fullName: `${name} Test`,
    company: 'Routing Test',
    email: 'digital-outage@example.invalid',
    title,
    body,
    serviceType: 'Not sure — route for me'
  });
  assert.equal(lane, expected, `${name} must route as operational dispatch work`);
}


const truckLiftPlatformRepair = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'Truck Lift Platform Test',
  company: 'Driver',
  email: 'truck-lift-platform@example.invalid',
  title: 'Onsite truck repair',
  body: 'The truck lift platform is stuck down and needs repair onsite.',
  serviceType: 'Not sure — route for me'
});
assert.equal(truckLiftPlatformRepair, 'AutoWorks', 'mechanical lift platforms must not be treated as digital platforms');


const vehicleAtServerRoomProject = classifyRevenueIntake({
  source: 'website_dispatch_form',
  fullName: 'Server Room Project Jump Test',
  company: 'Driver',
  email: 'server-room-jump@example.invalid',
  title: 'Need a jump start',
  body: 'My car is in the server room project parking area.',
  serviceType: 'Not sure — route for me'
});
assert.equal(vehicleAtServerRoomProject, 'AutoWorks', 'a vehicle object must not lose to later parking or project landmarks');


for (const [name, title, body, expected] of [
  ['dumpster for server racks', 'Need a dumpster', 'Need a dumpster for old server racks.', 'Hauling'],
  ['badge reader will not charge', 'Badge reader wont charge', 'Please help.', 'Dispatch']
]) {
  const lane = classifyRevenueIntake({
    source: 'website_dispatch_form',
    fullName: `${name} Test`,
    company: 'Facility',
    email: 'equipment-routing@example.invalid',
    title,
    body,
    serviceType: 'Not sure — route for me'
  });
  assert.equal(lane, expected, `${name} must route by physical disposal or equipment fault intent`);
}

const pluralQuoteScore = scoreRevenueIntake({
  source: 'test',
  fullName: 'Quote Test',
  company: 'Client Site',
  email: 'quote@example.invalid',
  title: 'Urgent onsite quotes for smart hands',
  body: 'Need service today.',
  serviceType: 'Smart Hands'
}, 'Dispatch');
assert.equal(pluralQuoteScore.priority, 'P0', 'plural quote language must retain the revenue cue');

const currencyAmountScore = scoreRevenueIntake({
  source: 'test',
  fullName: 'Budget Test',
  company: 'Client Site',
  email: 'budget@example.invalid',
  title: 'Urgent managed IT service',
  body: 'Approved budget is $5000 and service is needed today.',
  serviceType: 'Smart Hands'
}, 'Dispatch');
assert.equal(currencyAmountScore.priority, 'P0', 'currency amounts at or above $500 must retain the revenue cue');

const score = scoreRevenueIntake({
  source: 'test',
  fullName: 'Score Test',
  company: 'Already Here LLC',
  email: 'score@example.invalid',
  title: 'Review $500 dispatch revenue opportunity',
  body: 'Client quote request.',
  serviceType: 'Dispatch',
  estimatedValueCents: 50000
}, 'Dispatch');
assert.equal(score.priority, 'P1');

const demos = buildRevenueCommandProofDemos();
assert.equal(demos.length, 5);
assert.deepEqual(new Set(demos.map((demo) => demo.lane)), new Set(['Dispatch', 'AutoWorks', 'Hauling', 'Procurement', 'Product / Affiliate']));

const webLead = buildRevenueIntakeProof({
  source: 'website_intake',
  sourceId: 'form-123',
  channel: 'web',
  fullName: 'Acme Contact',
  company: 'Acme Inc',
  domain: 'acme.example.invalid',
  email: 'buyer@acme.example.invalid',
  phone: '(602) 555-0100',
  title: 'Dispatch request from website',
  body: 'Need same-day dispatch help.',
  submittedAt: '2026-06-18T12:00:00.000Z'
});
const smsLead = buildRevenueIntakeProof({
  source: 'sms_intake',
  sourceId: 'sms-456',
  channel: 'sms',
  fullName: 'Different Name',
  company: 'ACME, INC.',
  email: 'Buyer@ACME.example.invalid',
  phone: '602-555-0100',
  title: 'SMS dispatch help',
  body: 'Same day dispatch from SMS.',
  submittedAt: '2026-06-18T13:00:00.000Z'
});
const webOrg = webLead.databaseReadyWrites.find((write) => write.table === 'organizations');
const smsOrg = smsLead.databaseReadyWrites.find((write) => write.table === 'organizations');
const webContact = webLead.databaseReadyWrites.find((write) => write.table === 'contacts');
const smsContact = smsLead.databaseReadyWrites.find((write) => write.table === 'contacts');
assert.ok(webOrg && smsOrg, 'organization writes should exist');
assert.ok(webContact && smsContact, 'contact writes should exist');
assert.equal(webOrg.id, smsOrg.id, 'same domain should resolve to one canonical organization');
assert.equal(webContact.id, smsContact.id, 'same normalized email should resolve to one canonical contact');
assert.notEqual(webLead.intakeId, smsLead.intakeId, 'different source IDs should still produce distinct intake records');

console.log('revenue command intake tests passed');


// Actual alternate JSON endpoint: uncertain review-only, no false persistence.
{
  const { getCanonicalStore, resetCanonicalStore } = await import('../lib/canonical-store.ts');
  const { POST } = await import('../app/api/revenue-command-spine/intake/route.ts');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir=mkdtempSync(join(tmpdir(),'generic-review-intake-'));
  const previous=Object.fromEntries(['NODE_ENV','VERCEL','CANONICAL_STORE_TYPE','CANONICAL_SQLITE_PATH','OCI_CANONICAL_URL','OCI_CANONICAL_API_KEY','UPSTASH_REDIS_REST_URL','UPSTASH_REDIS_REST_TOKEN','AHFOS_INTERNAL_API_KEY'].map(key=>[key,process.env[key]]));
  const priorFetch=globalThis.fetch;
  let requests=0, external=0;
  globalThis.fetch=async()=>{external++;throw Error('unexpected outbound fetch')};
  const request=(serviceType,attrs={},key)=>new Request('http://localhost/api/revenue-command-spine/intake',
    {method:'POST',headers:{'Content-Type':'application/json','x-real-ip':'192.0.2.'+(++requests),'x-internal-api-key':'synthetic-generic-key','Idempotency-Key':key??'generic-proof-key-'+requests},body:JSON.stringify({
      fullName:'Synthetic intake',company:'QA',email:'synthetic@example.invalid', title:'Review test '+requests,
      source:'test_generic_review',body:'Payment platform down',serviceType,...attrs
    })});
  try {
    delete process.env.VERCEL;delete process.env.OCI_CANONICAL_URL;delete process.env.OCI_CANONICAL_API_KEY;
    delete process.env.UPSTASH_REDIS_REST_URL;delete process.env.UPSTASH_REDIS_REST_TOKEN;
    process.env.NODE_ENV='production';process.env.AHFOS_INTERNAL_API_KEY='synthetic-generic-key';
    process.env.CANONICAL_STORE_TYPE='memory';resetCanonicalStore();
    const unauthenticated = request('Not sure — route for me');
    unauthenticated.headers.delete('x-internal-api-key');
    assert.equal((await POST(unauthenticated)).status,401);
    assert.equal((await POST(request('Not sure — route for me'))).status,503);
    assert.equal((await getCanonicalStore().queryTable('reviews')).length,0);
    // Config says SQLite but cannot open file; actual instance falls back to memory.
    process.env.CANONICAL_STORE_TYPE='sqlite';process.env.CANONICAL_SQLITE_PATH=join(dir,'missing','bad.db');resetCanonicalStore();
    assert.equal((await POST(request('Not sure — route for me'))).status,503);
    process.env.CANONICAL_SQLITE_PATH=join(dir,'canonical.db');resetCanonicalStore();
    const store=getCanonicalStore();
    let writes=0;
    const execute=store.executeWrites.bind(store);
    store.executeWrites=async()=>{writes++;return {ok:false,failed:[],insertedIds:[]}};
    assert.equal((await POST(request('Not sure — route for me'))).status,503);
    assert.equal(writes,1);
    store.executeWrites=async()=>{writes++;throw Error('synthetic store outage')};
    assert.equal((await POST(request('Not sure — route for me'))).status,503);
    assert.equal(writes,2);
    store.executeWrites=execute;
    const missingKey=request('Not sure — route for me');missingKey.headers.delete('idempotency-key');
    assert.equal((await POST(missingKey)).status,400);
    const replayKey='generic-proof-replay-12345';
    const held=await POST(request('Not sure — route for me',{title:'Stable test'},replayKey));
    assert.equal(held.status,200);
    const heldBody=await held.json();assert.equal(heldBody.reviewRequired,true);assert.equal(heldBody.followUpStatus,'held_for_review');
    const replay=await POST(request('Not sure — route for me',{title:'Stable test'},replayKey));
    assert.equal(replay.status,200);const replayBody=await replay.json();assert.equal(replayBody.deduplicated,true);assert.equal(replayBody.intakeId,heldBody.intakeId);
    const changed=await POST(request('Procurement',{title:'Stable test'},replayKey));assert.equal(changed.status,409);
    const procurement=await POST(request('Procurement'));
    assert.equal(procurement.status,200);assert.equal((await procurement.json()).followUpStatus,'held_for_review');
    assert.equal((await store.queryTable('followups')).length,0);
    const leads=await store.queryTable('leads');
    assert.ok(leads.every(l=>l.source_channel==='api_revenue_command_intake' && l.declared_source==='test_generic_review'));
    assert.equal((await store.queryTable('dispatches')).length,0);
    assert.equal((await store.queryTable('reviews')).length,2);
    const explicit=await POST(request('Commercial cabling planning'));
    assert.equal(explicit.status,200);assert.equal((await explicit.json()).followUpStatus,'created');
    assert.equal((await store.queryTable('dispatches')).length,1);
    assert.equal((await store.queryTable('followups')).length,1);
    assert.equal(external,0);
  } finally {
    globalThis.fetch=priorFetch;resetCanonicalStore();
    for(const [key,value] of Object.entries(previous)) if(value===undefined)delete process.env[key];else process.env[key]=value;
    rmSync(dir,{recursive:true,force:true});
  }
  console.log('PASS generic intake durable instance gate, rejected/throwing writes, 2 review-only without dispatch/followup, explicit cabling lane, no outbound calls');
}
