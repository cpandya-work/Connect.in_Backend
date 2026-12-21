const express = require('express');
const {
  getFeedCtrl,
  getFeedWebCtrl,
  getBusinessFeedCtrl,
  askAiSearchCtrl,
  getAskAiRecentRequestsCtrl,
  toggleAskAiAutoConnectCtrl,
} = require('../controllers/feed.controller');
const { protect } = require('../middlewares/auth.middleware');

const router = express.Router();

router.use(protect);
router.get('/', getFeedCtrl);
router.get('/web', getFeedWebCtrl);
router.get('/businesses', getBusinessFeedCtrl);
router.post('/ask-ai', askAiSearchCtrl);
router.post('/ask-ai/auto-connect', toggleAskAiAutoConnectCtrl);
router.get('/ask-ai/recent', getAskAiRecentRequestsCtrl);

module.exports = router;