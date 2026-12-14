const express = require('express');
const { protect, optionalAuth } = require('../middlewares/auth.middleware');
const { listCityCtrl, listSkillCtrl, listInterestCtrl, listHabitsCtrl, listCompaniesCtrl, listIndustriesCtrl, listCardsCtrl, listAuthBannersCtrl, listSportCtrl, listPositionsCtrl, getPopupOfferCtrl, getFeaturedOfferCtrl, clickCardCtrl, listBusinessCategoriesCtrl, listOfferCategoriesCtrl, trackEmailOpenCtrl, trackEmailClickCtrl } = require('../controllers/list.controller');

const router = express.Router();

// Public routes — no auth needed for reference lists
router.get('/auth-banners', listAuthBannersCtrl);
router.get('/city', listCityCtrl);
router.get('/industries', listIndustriesCtrl);
router.get('/companies', listCompaniesCtrl);
router.get('/positions', listPositionsCtrl);
router.get('/position', listPositionsCtrl);
router.get('/business-categories', listBusinessCategoriesCtrl);
router.get('/offer-categories', listOfferCategoriesCtrl);
router.get('/cards', optionalAuth, listCardsCtrl);
router.get('/featured-offer', optionalAuth, getFeaturedOfferCtrl);
router.post('/cards/:id/click', optionalAuth, clickCardCtrl);
router.get('/email-open', trackEmailOpenCtrl);
router.head('/email-open', trackEmailOpenCtrl);
router.get('/email-click', trackEmailClickCtrl);

router.use(protect);

router.get('/skill', listSkillCtrl);
router.get('/interest', listInterestCtrl);
router.get('/habits', listHabitsCtrl);
router.get('/popup-offer', getPopupOfferCtrl);
router.get('/sport', listSportCtrl);

module.exports = router;