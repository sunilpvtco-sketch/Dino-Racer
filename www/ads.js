/* Diano Racer — Google AdMob service.
 * Rewarded ads are always the player's choice; interstitials only show at a
 * natural break after game over and are rate limited (see AD_CFG).
 * In the Android app this talks to @capacitor-community/admob. In a browser
 * (preview) it shows a short "demo ad" card instead, so the flow can be tried. */
'use strict';
const AD_TEST_IDS = { rewarded: 'ca-app-pub-3940256099942544/5224354917', interstitial: 'ca-app-pub-3940256099942544/1033173712', banner: 'ca-app-pub-3940256099942544/6300978111' };
// banner: paste the live Banner ad unit id here; until then live builds show no banner (test mode shows Google's test banner)
const AD_LIVE_IDS = { rewarded: 'ca-app-pub-9774007340367382/9354970510', interstitial: 'ca-app-pub-9774007340367382/1685906041', banner: '' };
// Developer test mode (Settings: tap the "ADS" line 7 times) shows Google test
// ads on this device only, so the owner never taps live ads on their own phone.
const AD_TEST = (() => { try { return localStorage.getItem('diano.adtest') === '1'; } catch (e) { return false; } })();
const AD_CFG = {
  testing: AD_TEST,
  rewardedId: (AD_TEST ? AD_TEST_IDS : AD_LIVE_IDS).rewarded,
  interstitialId: (AD_TEST ? AD_TEST_IDS : AD_LIVE_IDS).interstitial,
  bannerId: (AD_TEST ? AD_TEST_IDS : AD_LIVE_IDS).banner,
  // Set true if the game is aimed at children under 13 (COPPA / Families policy).
  childDirected: false,
  interEvery: 3,          // at most one interstitial every 3rd finished run
  interGapMs: 120000,     // and at least 2 minutes apart
  interMinRuns: 2,        // never in a player's first 2 runs
  afterRewardMs: 60000,   // never right after a rewarded ad
  daily: { coins: 5, booster: 3 },
  freeCoins: 150,
  webDemo: true           // browser preview: simulate rewarded ads with a 3 s card
};

const Ads = (() => {
  const cap = window.Capacitor;
  const native = !!(cap && cap.isNativePlatform && cap.isNativePlatform());
  const A = native && cap.Plugins ? cap.Plugins.AdMob : null;
  const S = { ready: false, rw: false, rwLoading: false, it: false, itLoading: false, busy: false, lastReward: 0, lastInter: 0, runsSince: 0, bWant: false, bShown: false, bMade: false };
  const subs = [];
  const notify = () => subs.forEach((f) => { try { f(); } catch (e) { /* ignore */ } });
  let hooks = { open() {}, close() {} };

  function loadRewarded() {
    if (!S.ready || S.rw || S.rwLoading) return;
    S.rwLoading = true;
    A.prepareRewardVideoAd({ adId: AD_CFG.rewardedId, isTesting: AD_CFG.testing })
      .then(() => { S.rw = true; S.rwLoading = false; notify(); })
      .catch(() => { S.rwLoading = false; notify(); setTimeout(loadRewarded, 30000); });
  }
  function loadInterstitial() {
    if (!S.ready || S.it || S.itLoading) return;
    S.itLoading = true;
    A.prepareInterstitial({ adId: AD_CFG.interstitialId, isTesting: AD_CFG.testing })
      .then(() => { S.it = true; S.itLoading = false; })
      .catch(() => { S.itLoading = false; setTimeout(loadInterstitial, 60000); });
  }

  // ---- banner: only on the menu and game-over screens, never during play or over a full-screen ad
  const setAdH = (h) => { document.documentElement.style.setProperty('--ad-h', (h || 0) + 'px'); document.body.classList.toggle('ad-on', !!h); };
  function syncBanner() {
    if (!A || !S.ready || !AD_CFG.bannerId) return;
    const want = S.bWant && !S.busy;
    if (want && !S.bShown) {
      S.bShown = true;
      const p = S.bMade ? A.resumeBanner() : A.showBanner({ adId: AD_CFG.bannerId, adSize: 'ADAPTIVE_BANNER', position: 'BOTTOM_CENTER', margin: 0, isTesting: AD_CFG.testing });
      S.bMade = true; Promise.resolve(p).catch(() => { S.bShown = false; S.bMade = false; setAdH(0); });
    } else if (!want && S.bShown) {
      S.bShown = false; setAdH(0); Promise.resolve(A.hideBanner()).catch(() => {});
    }
  }
  function banner(on) { S.bWant = !!on; syncBanner(); }

  async function init(h) {
    if (h) hooks = Object.assign(hooks, h);
    if (!A) return;
    try {
      await A.initialize({ initializeForTesting: AD_CFG.testing, tagForChildDirectedTreatment: AD_CFG.childDirected, tagForUnderAgeOfConsent: AD_CFG.childDirected });
      // Google UMP consent (GDPR / EEA). Shows the form only where it is required.
      try {
        let c = await A.requestConsentInfo({ tagForUnderAgeOfConsent: AD_CFG.childDirected });
        if (c && c.isConsentFormAvailable && c.status === 'REQUIRED') c = (await A.showConsentForm()) || c;
        S.privacyOptions = !!(c && c.privacyOptionsRequirementStatus === 'REQUIRED');
      } catch (e) { /* consent service unavailable: ads stay non-personalised */ }
      S.ready = true; notify();
      A.addListener('bannerAdSizeChanged', (sz) => { if (S.bShown) setAdH(sz && sz.height); });
      A.addListener('bannerAdFailedToLoad', () => { setAdH(0); S.bMade = false; S.bShown = false; });
      syncBanner();
      loadRewarded(); loadInterstitial();
      window.addEventListener('online', () => { loadRewarded(); loadInterstitial(); });
    } catch (e) { S.ready = false; }
  }

  // ---- rewarded --------------------------------------------------------
  const rewardedReady = () => !S.busy && (A ? S.rw : AD_CFG.webDemo);

  function demoAd(kind) {
    return new Promise((res) => {
      const el = document.getElementById('adDemo');
      if (!el) return res(true);
      let n = kind === 'inter' ? 2 : 3;
      el.querySelector('b').textContent = kind === 'inter' ? 'AD BREAK' : 'REWARDED AD';
      const cnt = el.querySelector('span');
      cnt.textContent = n; el.hidden = false;
      const iv = setInterval(() => { n--; cnt.textContent = n; if (n <= 0) { clearInterval(iv); el.hidden = true; res(true); } }, 1000);
    });
  }

  async function showRewarded() {
    if (!rewardedReady()) return false;
    S.busy = true; syncBanner(); notify(); hooks.open();
    let got = false;
    try {
      if (!A) got = await demoAd('reward');
      else {
        got = await new Promise((res) => {
          let earned = false, done = false; const hs = [];
          const finish = () => { if (done) return; done = true; hs.forEach((p) => Promise.resolve(p).then((x) => x && x.remove())); res(earned); };
          hs.push(A.addListener('onRewardedVideoAdReward', () => { earned = true; }));
          hs.push(A.addListener('onRewardedVideoAdDismissed', () => setTimeout(finish, 250)));
          hs.push(A.addListener('onRewardedVideoAdFailedToShow', finish));
          A.showRewardVideoAd().then(() => { earned = true; }).catch(finish);
        });
        S.rw = false; setTimeout(loadRewarded, 300);
      }
    } catch (e) { got = false; }
    S.busy = false; S.lastReward = Date.now(); hooks.close(); notify(); syncBanner();
    return got;
  }

  // ---- interstitial ----------------------------------------------------
  function runFinished() { S.runsSince++; }
  function interDue(totalRuns) {
    const now = Date.now();
    return totalRuns > AD_CFG.interMinRuns && S.runsSince >= AD_CFG.interEvery &&
      now - S.lastInter >= AD_CFG.interGapMs && now - S.lastReward >= AD_CFG.afterRewardMs && !S.busy;
  }
  async function maybeInterstitial(totalRuns) {
    if (!interDue(totalRuns)) return false;
    if (A && !S.it) { loadInterstitial(); return false; }
    S.busy = true; syncBanner(); hooks.open();
    try {
      if (!A) await demoAd('inter');
      else {
        await new Promise((res) => {
          let done = false; const hs = [];
          const finish = () => { if (done) return; done = true; hs.forEach((p) => Promise.resolve(p).then((x) => x && x.remove())); res(); };
          hs.push(A.addListener('interstitialAdDismissed', finish));
          hs.push(A.addListener('interstitialAdFailedToShow', finish));
          A.showInterstitial().catch(finish);
          setTimeout(finish, 90000);
        });
        S.it = false; setTimeout(loadInterstitial, 300);
      }
    } catch (e) { /* ignore */ }
    S.busy = false; S.lastInter = Date.now(); S.runsSince = 0; hooks.close(); syncBanner();
    return true;
  }

  return {
    // players in the EEA/UK must be able to change their ad consent later (Settings → Ad privacy choices)
    get privacyOptions() { return !!(A && S.privacyOptions); },
    async showPrivacyOptions() { if (A) { try { await A.showPrivacyOptionsForm(); } catch (e) { /* unavailable */ } } },
    init, showRewarded, maybeInterstitial, runFinished, rewardedReady, banner,
    onChange(f) { subs.push(f); },
    get native() { return !!A; },
    get state() { return Object.assign({}, S); }
  };
})();
window.Ads = Ads;
