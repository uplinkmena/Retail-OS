import { createApp } from 'vue';
import { createRouter, createWebHistory } from 'vue-router';
import { t } from '../i18n';
import '../ui/tokens.css';
import '../ui/looks-2026.css';
import '../ui/decor/decor.css';
import App from './App.vue';
import { api, setAuthHandlers } from '../api';
import { bootTheme } from '../theme';
import { me, loadMe, firstRun } from './session';
import { adminOpen, askAdminPassword, isAdminPath, touchAdmin } from './adminLock';
import { pageOpened } from './opened';
import { checkBuild } from './updating';
import { platformMe, loadPlatformMe } from '../platform/session';
import { loadShop, loadShopper, shopper } from '../shop/store';
import { loadBrand } from '../brand';

bootTheme();
loadBrand();

const routes = [
  // store back office
  { path: '/login', component: () => import('./views/Login.vue'), meta: { public: true } },
  { path: '/setup', component: () => import('./views/Setup.vue'), meta: { public: true, bare: true } },
  { path: '/welcome', component: () => import('./views/Welcome.vue'), meta: { public: true } },
  { path: '/', component: () => import('./views/Home.vue') },
  // the nursery: the gate, the room, the children, their fees and the bus
  { path: '/gate', component: () => import('./views/NurseryGate.vue') },
  { path: '/room', component: () => import('./views/NurseryRoom.vue') },
  { path: '/children', component: () => import('./views/NurseryChildren.vue') },
  { path: '/children/:id', component: () => import('./views/NurseryChild.vue') },
  { path: '/enquiries', component: () => import('./views/NurseryEnquiries.vue') },
  { path: '/nursery-fees', component: () => import('./views/NurseryFees.vue') },
  { path: '/bus', component: () => import('./views/NurseryBus.vue') },
  { path: '/nursery-setup', component: () => import('./views/NurserySetup.vue') },
  { path: '/nursery-cards', component: () => import('./views/NurseryCards.vue'), meta: { bare: true } },
  // the events hall: the month, the bookings, each booking's money, the contract
  { path: '/events', component: () => import('./views/EventsBookings.vue') },
  { path: '/events/today', component: () => import('./views/EventsHome.vue') },
  { path: '/events/calendar', component: () => import('./views/EventsCalendar.vue') },
  { path: '/events/setup', component: () => import('./views/EventsSetup.vue') },
  { path: '/events/new', component: () => import('./views/EventBookingForm.vue') },
  { path: '/events/:id', component: () => import('./views/EventBooking.vue') },
  { path: '/events/:id/edit', component: () => import('./views/EventBookingForm.vue') },
  { path: '/events/:id/contract', component: () => import('./views/EventContract.vue'), meta: { bare: true } },
  // the rental shop: today, the bookings, the pieces and their two weeks
  { path: '/rental', component: () => import('./views/RentalHome.vue') },
  { path: '/rentals', component: () => import('./views/RentalOrders.vue') },
  { path: '/rentals/new', component: () => import('./views/RentalNew.vue') },
  { path: '/rentals/calendar', component: () => import('./views/RentalCalendar.vue') },
  { path: '/rentals/:id', component: () => import('./views/RentalOrder.vue') },
  { path: '/rentals/:id/contract', component: () => import('./views/RentalContract.vue'), meta: { bare: true } },
  { path: '/rental-items', component: () => import('./views/RentalItems.vue') },
  // the laundry: the counter, the tickets, the work floor, the price list, the paper
  { path: '/laundry', component: () => import('./views/LaundryOrders.vue') },
  { path: '/laundry/today', component: () => import('./views/LaundryHome.vue') },
  { path: '/laundry/new', component: () => import('./views/LaundryCounter.vue') },
  { path: '/laundry/work', component: () => import('./views/LaundryWork.vue') },
  { path: '/laundry/setup', component: () => import('./views/LaundrySetup.vue') },
  { path: '/laundry/:id', component: () => import('./views/LaundryOrder.vue') },
  { path: '/laundry/:id/print', component: () => import('./views/LaundryPrint.vue'), meta: { bare: true } },
  // the bakery: the morning's supply to cafés and grocers, their accounts, the drivers' paper
  { path: '/bakery', component: () => import('./views/BakeryHome.vue') },
  { path: '/supply', component: () => import('./views/SupplyDay.vue') },
  { path: '/supply/accounts', component: () => import('./views/SupplyAccounts.vue') },
  { path: '/supply/print', component: () => import('./views/SupplyPrint.vue'), meta: { bare: true } },
  // the bookshop: school lists and their orders, the copy counter, outside books
  { path: '/books', component: () => import('./views/BookHome.vue') },
  { path: '/lists', component: () => import('./views/BookLists.vue') },
  { path: '/lists/:id', component: () => import('./views/BookList.vue') },
  { path: '/list-orders', component: () => import('./views/ListOrders.vue') },
  { path: '/print', component: () => import('./views/PrintCounter.vue') },
  { path: '/holds', component: () => import('./views/BookHolds.vue') },
  { path: '/book-setup', component: () => import('./views/BookSetup.vue') },
  // the vet clinic: the day's queue, the pets, the exam, boarding, the paper
  // the auto parts shop: the finder at the counter, parts asked for, the customers' cars, numbers and fitment
  { path: '/devices', component: () => import('./views/Devices.vue') },
  // the workshop: the day, the board, the measuring screen, one job, wages, setup
  { path: '/jobs/today', component: () => import('./views/JobsHome.vue') },
  { path: '/jobs', component: () => import('./views/JobsBoard.vue') },
  { path: '/jobs/new', component: () => import('./views/JobNew.vue') },
  { path: '/jobs/wages', component: () => import('./views/JobsWages.vue') },
  { path: '/jobs/setup', component: () => import('./views/JobsSetup.vue') },
  { path: '/jobs/:id', component: () => import('./views/JobPage.vue') },
  { path: '/jobs/:id/edit', component: () => import('./views/JobNew.vue') },
  { path: '/jobs/:id/quote', component: () => import('./views/JobQuotePrint.vue'), meta: { bare: true } },
  // the butcher: the day, the morning's prices, the wall board, breakdowns, setup
  { path: '/butcher/today', component: () => import('./views/ButcherHome.vue') },
  { path: '/butcher/prices', component: () => import('./views/ButcherPrices.vue') },
  { path: '/butcher/board', component: () => import('./views/ButcherBoard.vue'), meta: { bare: true } },
  { path: '/butcher/breakdowns', component: () => import('./views/ButcherBreakdowns.vue') },
  { path: '/butcher/setup', component: () => import('./views/ButcherSetup.vue') },
  // building materials and timber: contractors and their sites, quotes, trips, the timber yard's cutting lists
  { path: '/contractors/today', component: () => import('./views/ContractorsHome.vue') },
  { path: '/contractors', component: () => import('./views/Contractors.vue') },
  { path: '/contractors/setup', component: () => import('./views/ContractorsSetup.vue') },
  { path: '/contractors/:id', component: () => import('./views/ContractorPage.vue') },
  { path: '/quotes', component: () => import('./views/Quotes.vue') },
  { path: '/quotes/new', component: () => import('./views/QuoteEdit.vue') },
  { path: '/quotes/:id', component: () => import('./views/QuoteEdit.vue') },
  { path: '/quotes/:id/print', component: () => import('./views/QuotePrint.vue'), meta: { bare: true } },
  { path: '/trips', component: () => import('./views/Trips.vue') },
  { path: '/timber', component: () => import('./views/TimberCut.vue') },
  { path: '/timber/:id/print', component: () => import('./views/TimberPrint.vue'), meta: { bare: true } },
  // the pharmacy: the day and the lookup, prescriptions, shortages, drug data, the controlled register
  { path: '/pharmacy/today', component: () => import('./views/PharmacyHome.vue') },
  { path: '/pharmacy/rx', component: () => import('./views/PharmacyRx.vue') },
  { path: '/pharmacy/rx/new', component: () => import('./views/PharmacyRxEdit.vue') },
  { path: '/pharmacy/rx/:id/edit', component: () => import('./views/PharmacyRxEdit.vue') },
  { path: '/pharmacy/rx/:id', component: () => import('./views/PharmacyRxView.vue') },
  { path: '/pharmacy/shortages', component: () => import('./views/PharmacyShortages.vue') },
  { path: '/pharmacy/drugs', component: () => import('./views/PharmacyDrugs.vue') },
  { path: '/pharmacy/controlled', component: () => import('./views/PharmacyControlled.vue') },
  // the price screen and the posters
  { path: '/signage', component: () => import('./views/Signage.vue') },
  { path: '/signage/print', component: () => import('./views/PosterPrint.vue'), meta: { bare: true } },
  // wallets and top-up: the desk, the closing, the setup
  { path: '/wallets', component: () => import('./views/WalletsDesk.vue') },
  { path: '/wallets/close', component: () => import('./views/WalletsClose.vue') },
  { path: '/wallets/setup', component: () => import('./views/WalletsSetup.vue') },
  // the florist: the day's deliveries, a new order, the card, customers' occasions
  { path: '/florist/today', component: () => import('./views/FloristHome.vue') },
  { path: '/florist/new', component: () => import('./views/FloristOrderNew.vue') },
  { path: '/florist/occasions', component: () => import('./views/FloristOccasions.vue') },
  { path: '/florist/:id/card', component: () => import('./views/FloristCard.vue'), meta: { bare: true } },
  // the tutoring centre: today, the door, groups and teachers, students and their cards, fees
  { path: '/tutor/today', component: () => import('./views/TutorHome.vue') },
  { path: '/tutor/attend', component: () => import('./views/TutorAttend.vue') },
  { path: '/tutor/groups', component: () => import('./views/TutorGroups.vue') },
  { path: '/tutor/students', component: () => import('./views/TutorStudents.vue') },
  { path: '/tutor/fees', component: () => import('./views/TutorFees.vue') },
  { path: '/tutor/cards', component: () => import('./views/TutorCards.vue'), meta: { bare: true } },
  // the gaming lounge: the board and the consoles
  { path: '/gaming/board', component: () => import('./views/GamingBoard.vue') },
  { path: '/gaming/setup', component: () => import('./views/GamingSetup.vue') },
  // furnished stays and small hotels, on the rental engine
  { path: '/stays/today', component: () => import('./views/StaysHome.vue') },
  { path: '/stays/calendar', component: () => import('./views/StaysCalendar.vue') },
  { path: '/stays/register', component: () => import('./views/StaysRegister.vue') },
  { path: '/stays/setup', component: () => import('./views/StaysSetup.vue') },
  // the tailor and the print shop run on the same job engine, each in its own words: same screens, their own door
  { path: '/tailor/today', component: () => import('./views/TailorHome.vue') },
  { path: '/tailor', component: () => import('./views/JobsBoard.vue') },
  { path: '/tailor/new', component: () => import('./views/JobNew.vue') },
  { path: '/tailor/wages', component: () => import('./views/JobsWages.vue') },
  { path: '/tailor/setup', component: () => import('./views/JobsSetup.vue') },
  { path: '/tailor/measures', component: () => import('./views/TailorMeasures.vue') },
  { path: '/tailor/measures/:id', component: () => import('./views/TailorMeasures.vue') },
  { path: '/tailor/:id', component: () => import('./views/JobPage.vue') },
  { path: '/tailor/:id/edit', component: () => import('./views/JobNew.vue') },
  { path: '/tailor/:id/quote', component: () => import('./views/JobQuotePrint.vue'), meta: { bare: true } },
  { path: '/optics/today', component: () => import('./views/OpticsHome.vue') },
  { path: '/optics', component: () => import('./views/JobsBoard.vue') },
  { path: '/optics/new', component: () => import('./views/OpticsNew.vue') },
  { path: '/optics/rx', component: () => import('./views/OpticsPeople.vue') },
  { path: '/optics/rx/:id', component: () => import('./views/OpticsPeople.vue') },
  { path: '/optics/wages', component: () => import('./views/JobsWages.vue') },
  { path: '/optics/setup', component: () => import('./views/JobsSetup.vue') },
  { path: '/optics/:id', component: () => import('./views/JobPage.vue') },
  { path: '/optics/:id/edit', component: () => import('./views/JobNew.vue') },
  { path: '/optics/:id/quote', component: () => import('./views/JobQuotePrint.vue'), meta: { bare: true } },
  { path: '/press/today', component: () => import('./views/PressHome.vue') },
  { path: '/press', component: () => import('./views/JobsBoard.vue') },
  { path: '/press/new', component: () => import('./views/JobNew.vue') },
  { path: '/press/wages', component: () => import('./views/JobsWages.vue') },
  { path: '/press/setup', component: () => import('./views/JobsSetup.vue') },
  { path: '/press/:id', component: () => import('./views/JobPage.vue') },
  { path: '/press/:id/edit', component: () => import('./views/JobNew.vue') },
  { path: '/press/:id/quote', component: () => import('./views/JobQuotePrint.vue'), meta: { bare: true } },
  { path: '/parts/today', component: () => import('./views/PartsHome.vue') },
  { path: '/parts', component: () => import('./views/PartsFinder.vue') },
  { path: '/parts/requests', component: () => import('./views/PartsRequests.vue') },
  { path: '/parts/cars', component: () => import('./views/PartsCars.vue') },
  { path: '/parts/cars/:id', component: () => import('./views/PartsCar.vue') },
  { path: '/parts/catalog', component: () => import('./views/PartsCatalog.vue') },
  { path: '/parts/setup', component: () => import('./views/PartsSetup.vue') },
  { path: '/vet/today', component: () => import('./views/VetHome.vue') },
  { path: '/pets', component: () => import('./views/VetPets.vue') },
  { path: '/pets/:id', component: () => import('./views/VetPet.vue') },
  { path: '/pets/:id/card', component: () => import('./views/VetRxPrint.vue'), meta: { bare: true } },
  { path: '/visits/:id', component: () => import('./views/VetVisit.vue') },
  { path: '/visits/:id/print', component: () => import('./views/VetRxPrint.vue'), meta: { bare: true } },
  { path: '/boarding', component: () => import('./views/VetStays.vue') },
  { path: '/vet/setup', component: () => import('./views/VetSetup.vue') },
  // the perfume shop: the mixing counter, its day, its scents and price grid
  { path: '/perfume', component: () => import('./views/PerfumeCounter.vue') },
  { path: '/perfume/today', component: () => import('./views/PerfumeHome.vue') },
  { path: '/perfume/setup', component: () => import('./views/PerfumeSetup.vue') },
  { path: '/staff', component: () => import('./views/Staff.vue') },
  { path: '/roles', component: () => import('./views/Roles.vue') },
  { path: '/branches', component: () => import('./views/Branches.vue') },
  { path: '/modules', component: () => import('./views/Modules.vue') },
  { path: '/settings/:section?', component: () => import('./views/Settings.vue') },
  { path: '/api-keys', component: () => import('./views/ApiKeys.vue') },
  { path: '/webhooks', component: () => import('./views/Webhooks.vue') },
  { path: '/payments', component: () => import('./views/Payments.vue') },
  { path: '/einvoice', component: () => import('./views/Einvoice.vue') },
  { path: '/kiosks', component: () => import('./views/Kiosks.vue') },
  { path: '/assistant', component: () => import('./views/Assistant.vue') },
  { path: '/mall', component: () => import('./views/Mall.vue') },
  { path: '/chat-orders', component: () => import('./views/ChatOrders.vue') },
  { path: '/floor', component: () => import('./views/Floor.vue') },
  { path: '/restaurant', component: () => import('./views/RestaurantSetup.vue') },
  { path: '/custom-orders', component: () => import('./views/CustomOrders.vue') },
  { path: '/production', component: () => import('./views/Production.vue') },
  // a sports complex: the front desk, the pitches, the timetable, and its setup
  { path: '/desk', component: () => import('./views/SportsDesk.vue') },
  { path: '/pitches', component: () => import('./views/SportsPitches.vue') },
  { path: '/classes', component: () => import('./views/SportsClasses.vue') },
  { path: '/sports-setup', component: () => import('./views/SportsSetup.vue') },
  { path: '/kitchen', component: () => import('./views/Kitchen.vue'), meta: { bare: true } },
  { path: '/checks/:id/print', component: () => import('./views/CheckPrint.vue'), meta: { bare: true } },
  { path: '/audit', component: () => import('./views/Audit.vue') },
  { path: '/products', component: () => import('./views/Products.vue') },
  { path: '/products/new', component: () => import('./views/ProductEdit.vue') },
  { path: '/products/:id', component: () => import('./views/ProductEdit.vue') },
  { path: '/catalog', component: () => import('./views/CatalogSetup.vue') },
  { path: '/stock', component: () => import('./views/Stock.vue') },
  { path: '/stock/moves', component: () => import('./views/StockMoves.vue') },
  { path: '/stock/adjustments', component: () => import('./views/Adjustments.vue') },
  { path: '/stock/adjustments/:id', component: () => import('./views/AdjustmentEdit.vue') },
  { path: '/stock/transfers', component: () => import('./views/Transfers.vue') },
  { path: '/stock/transfers/:id', component: () => import('./views/TransferEdit.vue') },
  { path: '/stock/counts', component: () => import('./views/Counts.vue') },
  { path: '/stock/counts/:id', component: () => import('./views/CountSheet.vue') },
  { path: '/stock/expiry', component: () => import('./views/Expiry.vue') },
  { path: '/stock/serials', component: () => import('./views/Serials.vue') },
  { path: '/pos', component: () => import('./views/Pos.vue'), meta: { bare: true } },
  { path: '/pos/display', component: () => import('./views/CustomerDisplay.vue'), meta: { bare: true } },
  { path: '/receipt/:id', component: () => import('./views/Receipt.vue'), meta: { bare: true } },
  { path: '/print-test', component: () => import('./views/PrintTest.vue'), meta: { bare: true, public: true } },
  { path: '/sales', component: () => import('./views/Sales.vue') },
  { path: '/shifts', component: () => import('./views/Shifts.vue') },
  { path: '/offline', component: () => import('./views/OfflineLog.vue') },
  { path: '/analytics', component: () => import('./views/Analytics.vue') },
  { path: '/automation', component: () => import('./views/Automation.vue') },
  { path: '/risk', component: () => import('./views/Risk.vue') },
  { path: '/auto-purchase', component: () => import('./views/AutoPurchase.vue') },
  { path: '/customers', component: () => import('./views/Customers.vue') },
  { path: '/whatsapp', component: () => import('./views/WhatsApp.vue') },
  { path: '/whatsapp/messages', component: () => import('./views/Messages.vue') },
  { path: '/orders', component: () => import('./views/Orders.vue') },
  { path: '/orders/new', component: () => import('./views/OrderNew.vue') },
  { path: '/delivery', component: () => import('./views/Delivery.vue') },
  { path: '/loyalty', component: () => import('./views/Loyalty.vue') },
  { path: '/coupons', component: () => import('./views/Coupons.vue') },
  { path: '/promotions', component: () => import('./views/Promotions.vue') },
  { path: '/price-lists', component: () => import('./views/PriceLists.vue') },
  { path: '/suppliers', component: () => import('./views/Suppliers.vue') },
  { path: '/purchases', component: () => import('./views/Purchases.vue') },
  { path: '/purchases/:id', component: () => import('./views/PurchaseEdit.vue') },
  { path: '/supplier-returns', component: () => import('./views/SupplierReturns.vue') },
  { path: '/rep', component: () => import('./views/Rep.vue') },
  // the service side of a shop: the hour, the queue, the device, the package
  { path: '/today', component: () => import('./views/Today.vue') },
  { path: '/appointments', component: () => import('./views/Appointments.vue') },
  { path: '/queue', component: () => import('./views/Queue.vue') },
  { path: '/repairs', component: () => import('./views/Repairs.vue') },
  { path: '/repairs/:id', component: () => import('./views/RepairTicket.vue') },
  { path: '/packages', component: () => import('./views/Packages.vue') },
  { path: '/warranties', component: () => import('./views/Warranties.vue') },
  { path: '/trade-ins', component: () => import('./views/TradeIns.vue') },
  // used goods with books of their own: devices, buying, selling, the box, people's accounts
  { path: '/used', component: () => import('./views/UsedHome.vue') },
  { path: '/used/devices', component: () => import('./views/UsedDevices.vue') },
  { path: '/used/devices/:id', component: () => import('./views/UsedDevice.vue') },
  { path: '/used/buy', component: () => import('./views/UsedBuy.vue') },
  { path: '/used/sell', component: () => import('./views/UsedSell.vue') },
  { path: '/used/invoices', component: () => import('./views/UsedInvoices.vue') },
  { path: '/used/cash', component: () => import('./views/UsedCash.vue') },
  { path: '/used/people', component: () => import('./views/UsedPeople.vue') },
  { path: '/used/print/:kind/:id', component: () => import('./views/UsedPrint.vue'), meta: { bare: true } },
  { path: '/used/counts', component: () => import('./views/UsedCounts.vue') },
  { path: '/used/counts/:id', component: () => import('./views/UsedCount.vue') },
  { path: '/used/reports', component: () => import('./views/UsedReports.vue') },
  { path: '/used/reports/print', component: () => import('./views/UsedReportPrint.vue'), meta: { bare: true } },
  // staff & attendance
  { path: '/hr', component: () => import('./views/HrHome.vue') },
  { path: '/hr/staff', component: () => import('./views/HrStaff.vue') },
  { path: '/hr/staff/:id', component: () => import('./views/HrPerson.vue') },
  { path: '/hr/attendance', component: () => import('./views/HrAttendance.vue') },
  { path: '/hr/leaves', component: () => import('./views/HrLeaves.vue') },
  { path: '/hr/advances', component: () => import('./views/HrAdvances.vue') },
  { path: '/hr/settings', component: () => import('./views/HrSettings.vue') },
  { path: '/hr/payroll', component: () => import('./views/HrPayroll.vue') },
  { path: '/hr/payslips/:id/print', component: () => import('./views/HrPayslipPrint.vue'), meta: { bare: true } },
  { path: '/hr/clock', component: () => import('./views/HrClock.vue'), meta: { bare: true } },
  // an employee's own page on their phone, opened from their personal link
  { path: '/e/:token?', component: () => import('./views/StaffApp.vue'), meta: { public: true, bare: true } },
  { path: '/installments', component: () => import('./views/Installments.vue') },
  { path: '/feedback', component: () => import('./views/Feedback.vue') },
  { path: '/driver', component: () => import('./views/Driver.vue') },
  // the supplier's door: one link, one purchase order, no account
  { path: '/po/:token', component: () => import('./views/SupplierPortal.vue'), meta: { public: true, bare: true } },
  // a TV on the shop's wall: today's prices by the screen's own key, no sign-in
  { path: '/board/:token', component: () => import('./views/PriceBoard.vue'), meta: { public: true, bare: true } },
  { path: '/kiosk', component: () => import('./views/Kiosk.vue'), meta: { public: true, bare: true } },
  // the member's card on their own phone, by its link
  { path: '/card/:token', component: () => import('./views/MemberCard.vue'), meta: { public: true, bare: true } },
  // a nursery's pickup pass on a phone at the gate
  { path: '/pass/:token', component: () => import('./views/PickupPass.vue'), meta: { public: true, bare: true } },
  // the mall: its shoppers by its link, a tracking link per order, and its own manager and couriers
  { path: '/mall/:slug', component: () => import('../mall/MallShop.vue'), meta: { public: true, bare: true } },
  { path: '/mall-track/:token', component: () => import('../mall/MallTrack.vue'), meta: { public: true, bare: true } },
  { path: '/mall-staff', component: () => import('../mall/MallStaff.vue'), meta: { public: true, bare: true } },
  // the customer's own app: one store, by its link, in that store's colours
  { path: '/s/:slug', component: () => import('../shop/views/ShopHome.vue'), meta: { shop: true } },
  { path: '/s/:slug/cart', component: () => import('../shop/views/ShopCart.vue'), meta: { shop: true } },
  { path: '/s/:slug/c/:token', component: () => import('../shop/views/ShopChat.vue'), meta: { shop: true } },
  { path: '/s/:slug/login', component: () => import('../shop/views/ShopLogin.vue'), meta: { shop: true } },
  { path: '/s/:slug/orders', component: () => import('../shop/views/ShopOrders.vue'), meta: { shop: true, mine: true } },
  { path: '/s/:slug/rewards', component: () => import('../shop/views/ShopRewards.vue'), meta: { shop: true, mine: true } },
  { path: '/s/:slug/ask', component: () => import('../shop/views/ShopAsk.vue'), meta: { shop: true, mine: true } },
  { path: '/s/:slug/orders/:id', component: () => import('../shop/views/ShopOrder.vue'), meta: { shop: true, mine: true } },
  { path: '/s/:slug/sports', component: () => import('../shop/views/ShopSports.vue'), meta: { shop: true } },
  { path: '/s/:slug/events', component: () => import('../shop/views/ShopEvents.vue'), meta: { shop: true } },
  { path: '/s/:slug/rental', component: () => import('../shop/views/ShopRental.vue'), meta: { shop: true } },
  { path: '/s/:slug/laundry', component: () => import('../shop/views/ShopLaundry.vue'), meta: { shop: true } },
  { path: '/s/:slug/lists', component: () => import('../shop/views/ShopLists.vue'), meta: { shop: true } },
  { path: '/s/:slug/pets', component: () => import('../shop/views/ShopPets.vue'), meta: { shop: true } },
  { path: '/s/:slug/pets/:id', component: () => import('../shop/views/ShopPets.vue'), meta: { shop: true, mine: true } },
  { path: '/s/:slug/jobs', component: () => import('../shop/views/ShopJobs.vue'), meta: { shop: true } },
  { path: '/s/:slug/parts', component: () => import('../shop/views/ShopParts.vue'), meta: { shop: true } },
  { path: '/s/:slug/perfumes', component: () => import('../shop/views/ShopPerfumes.vue'), meta: { shop: true } },
  { path: '/s/:slug/child/:id', component: () => import('../shop/views/ShopNurseryChild.vue'), meta: { shop: true, mine: true } },
  { path: '/s/:slug/join', component: () => import('../shop/views/ShopNurseryJoin.vue'), meta: { shop: true } },
  { path: '/s/:slug/book', component: () => import('../shop/views/ShopBook.vue'), meta: { shop: true, mine: true } },
  { path: '/s/:slug/pay', component: () => import('../shop/views/ShopPayments.vue'), meta: { shop: true, mine: true } },
  { path: '/s/:slug/basket', component: () => import('../shop/views/ShopBasket.vue'), meta: { shop: true, mine: true } },
  { path: '/labels', component: () => import('./views/Labels.vue') },
  { path: '/labels/print', component: () => import('./views/LabelsPrint.vue'), meta: { bare: true } },
  { path: '/account', component: () => import('./views/Account.vue'), meta: { allowPending: true } },
  // UPLINKO platform console
  { path: '/platform/login', component: () => import('../platform/views/PlatformLogin.vue'), meta: { public: true, platform: true } },
  { path: '/platform', component: () => import('../platform/views/PlatformOverview.vue'), meta: { platform: true } },
  { path: '/platform/stores', component: () => import('../platform/views/Stores.vue'), meta: { platform: true } },
  { path: '/platform/stores/new', component: () => import('../platform/views/NewStore.vue'), meta: { platform: true } },
  { path: '/platform/stores/:id', component: () => import('../platform/views/StoreDetail.vue'), meta: { platform: true } },
  { path: '/platform/malls', component: () => import('../platform/views/Malls.vue'), meta: { platform: true } },
  { path: '/platform/catalog', component: () => import('../platform/views/Catalog.vue'), meta: { platform: true } },
  { path: '/platform/global-catalog', component: () => import('../platform/views/GlobalCatalog.vue'), meta: { platform: true } },
  { path: '/platform/audit', component: () => import('../platform/views/PlatformAudit.vue'), meta: { platform: true } },
  { path: '/platform/license', component: () => import('../platform/views/PlatformLicense.vue'), meta: { platform: true } },
  { path: '/platform/support', component: () => import('../platform/views/PlatformSupport.vue'), meta: { platform: true } },
  { path: '/platform/settings', component: () => import('../platform/views/PlatformSettings.vue'), meta: { platform: true } },
  { path: '/platform/trials', component: () => import('../platform/views/PlatformTrials.vue'), meta: { platform: true } },
  { path: '/platform/security', component: () => import('../platform/views/PlatformSecurity.vue'), meta: { platform: true } },
  { path: '/platform/:pathMatch(.*)*', redirect: '/platform' },
  { path: '/:pathMatch(.*)*', redirect: '/' },
];
const router = createRouter({ history: createWebHistory('/'), routes, scrollBehavior: () => ({ top: 0 }) });
// a page left open across an update asks for screens the new version no longer has under the same name: open the screen afresh
router.onError((err, to) => {
  if (/Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(String(err?.message || err))) {
    // once a minute at most for the same screen: a screen that is really broken must not reload forever
    const key = 'ros.chunk-reload';
    try {
      const [path, at] = String(sessionStorage.getItem(key) || '').split('@');
      if (path === to.fullPath && Date.now() - Number(at) < 60000) return;
      sessionStorage.setItem(key, `${to.fullPath}@${Date.now()}`);
    } catch { /* reload anyway */ }
    location.assign(to.fullPath);
  }
});

router.beforeEach(async (to, from) => {
  if (to.meta.shop) {
    try { await loadShop(String(to.params.slug)); } catch { return { path: '/', query: { unknown_store: String(to.params.slug) } }; }
    if (shopper.value === null) await loadShopper();
    if (to.meta.mine && !shopper.value) return { path: `/s/${to.params.slug}/login`, query: { next: to.fullPath } };
    return true;
  }
  // the Windows program opens on its first-run screen until it is activated and has a shop
  // (a server that did not answer is asked again on the next screen, rather than remembered as «no first run»)
  if (firstRun.needed === null) firstRun.needed = await api.get('/api/v1/setup').then((r: any) => !!r.needed).catch(() => null);
  if (firstRun.needed && to.path !== '/setup' && !to.path.startsWith('/platform')) return { path: '/setup' };
  if (to.path === '/setup' && firstRun.needed) return true;
  if (to.meta.public) return true;
  if (to.meta.platform) {
    if (platformMe.value) return true;
    await loadPlatformMe();
    return platformMe.value ? true : { path: '/platform/login', query: to.fullPath !== '/platform' ? { next: to.fullPath } : {} };
  }
  if (!me.value) await loadMe();
  if (!me.value) return { path: '/login', query: to.fullPath !== '/' ? { next: to.fullPath } : {} };
  if (me.value.user.must_change_password && !to.meta.allowPending) return { path: '/account', query: { force: '1' } };
  // «قفل الإدارة»: the section where the shop is set up opens with the owner's password (adminLock.ts); a page inside it keeps it open
  if (isAdminPath(to.path) && me.value.admin_lock?.on) {
    if (adminOpen()) touchAdmin();
    else if (!(await askAdminPassword())) return from.matched.length ? false : '/';
  }
  return true;
});
setAuthHandlers({
  unauthorized: (url) => {
    // the customer's app has its own door; a 401 there must never throw a shopper at the staff login
    if (url.includes('/api/v1/shop/')) {
      shopper.value = null;
      const m = /^\/s\/([^/]+)/.exec(location.pathname);
      if (m && !location.pathname.endsWith('/login')) router.push({ path: `/s/${m[1]}/login`, query: { next: location.pathname } });
      return;
    }
    const platform = url.includes('/api/v1/platform/');
    if (platform) { platformMe.value = null; if (!location.pathname.startsWith('/platform/login')) router.push({ path: '/platform/login', query: { expired: '1' } }); }
    else { me.value = null; if (!location.pathname.startsWith('/login')) router.push({ path: '/login', query: { expired: '1' } }); }
  },
  passwordChange: () => router.push({ path: '/account', query: { force: '1' } }),
  // a change in the administration section after its quarter of an hour ran out: ask, and the change goes through on the same click
  adminLocked: () => askAdminPassword(true),
});

/**
 * The same service worker the customer's app uses, registered for the staff app too — because a till that
 * cannot even load its own page when the line drops has nothing to sell from. It keeps the app shell and
 * the photos; it never keeps an API answer.
 * Not in the program's own window on the shop's PC: the server is on that same PC, so a kept copy there could
 * only ever show an older version after an update. One that an earlier version registered there is dropped.
 */
if ('serviceWorker' in navigator) {
  if ((window as any).__TAURI_INTERNALS__) {
    navigator.serviceWorker.getRegistrations().then((all) => all.forEach((r) => r.unregister())).catch(() => undefined);
    if ('caches' in window) caches.keys().then((keys) => keys.filter((k) => k.startsWith('ros-shell')).forEach((k) => caches.delete(k))).catch(() => undefined);
  } else navigator.serviceWorker.register('/sw.js').catch(() => undefined);
}

const app = createApp(App);
app.config.globalProperties.$t = t;
app.use(router).mount('#app');
// the first screen opened: the program's window stops waiting for it (opened.ts). A page kept from another version than the
// server's opens again from the server (updating.ts).
router.isReady().then(() => pageOpened(), () => undefined);
void checkBuild();
