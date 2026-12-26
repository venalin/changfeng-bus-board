/* 长风站牌 · 久事公交实时到站
 * 纯前端静态页面：线路站点来自 assets/routes.js，实时到站按需请求上海随申行开放接口。
 */
(() => {
  'use strict';

  const DATA = window.BUS_APP_DATA;
  const mainEl = document.getElementById('main');
  const toastEl = document.getElementById('toast');

  if (!DATA || !Array.isArray(DATA.routes) || !DATA.routes.length) {
    if (mainEl) {
      mainEl.innerHTML = '<div class="notice is-error"><strong>线路数据未加载</strong><span>请刷新页面重试。</span></div>';
    }
    return;
  }

  const ROUTES = DATA.routes;
  const ROUTE_BY_ID = Object.fromEntries(ROUTES.map((route) => [route.id, route]));
  const ACCENT_RGB = Object.fromEntries(ROUTES.map((route) => [route.id, hexToRgb(route.accent)]));
  // 首页卡片（一个站牌一张卡；136 路有两个站牌）。顺序由 routes.js 的 homeCards 决定。
  const HOME_CARDS = (Array.isArray(DATA.homeCards) && DATA.homeCards.length
    ? DATA.homeCards
    : ROUTES.map((route) => ({
        id: route.id,
        routeId: route.id,
        stopName: route.home.stopName,
        direction: route.home.direction,
        toward: route.home.toward,
        note: route.home.note,
      }))
  )
    .map((card) => {
      const route = ROUTE_BY_ID[card.routeId];
      if (!route) return null;
      return {
        ...card,
        id: String(card.id || card.routeId),
        route,
        name: route.name,
        short: route.short,
        accent: route.accent,
      };
    })
    .filter(Boolean);
  const HOME_CARD_BY_ID = Object.fromEntries(HOME_CARDS.map((card) => [card.id, card]));
  const CITY_CODE = (DATA.meta && DATA.meta.cityCode) || '310100';
  const API_BASE = 'https://api.shmaas.net';
  const DIRECT_MODE = new URLSearchParams(location.search).has('direct');
  const CACHE_TTL_MS = 24000;
  const RELAY_BATCH_TIMEOUT_MS = 4000;
  const RELAY_TOTAL_BUDGET_MS = 15000;
  const RELAY_BATCH_SIZE = 3;
  const RELAY_COOLDOWN_MS = 5 * 60 * 1000;
  const CORX_PUBLIC_KEY = 'corx_wurhkSx9Z5GkXBs85bu8iyqJ-963qATW';
  // 公开只读的 CORS 转发服务：把同样的 GET 请求原样转给随申行接口，并补上跨域响应头。
  // 每批同时并发尝试 3 个通道，谁先成功用谁；一批全失败再换下一批，避免被单个慢/挂通道拖死。
  const RELAYS = [
    { id: 'cors.dev', build: (target) => `https://proxy.cors.dev/${target}` },
    { id: 'cors.tools', build: (target) => `https://cors.tools/proxy?url=${encodeURIComponent(target)}` },
    { id: 'corx', build: (target) => `https://corx.envx.cn/fetch?url=${encodeURIComponent(target)}&corx-key=${CORX_PUBLIC_KEY}` },
    { id: 'corsmirror', build: (target) => `https://corsmirror.com/v1?url=${encodeURIComponent(target)}` },
    { id: 'cors-anywhere', build: (target) => `https://cors-anywhere.com/${target}` },
    { id: 'yumus', build: (target) => `https://proxy.yumus.cn/${target}` },
    { id: 'allorigins', build: (target) => `https://api.allorigins.win/raw?url=${encodeURIComponent(target)}` },
    { id: 'codetabs', build: (target) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(target)}` },
    { id: 'cors.lol', build: (target) => `https://api.cors.lol/?url=${encodeURIComponent(target)}` },
  ];
  // 只看是否下雨：Open-Meteo 免费、无需 key，坐标取长风公园附近；直连失败时走上面的转发池。
  const WEATHER_URL = 'https://api.open-meteo.com/v1/forecast?latitude=31.230&longitude=121.405&current=precipitation,rain,showers,weather_code&timezone=Asia%2FShanghai&forecast_days=1';
  const WEATHER_TTL_MS = 10 * 60 * 1000;
  const WEATHER_RAIN_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99]);
  const WEATHER_SNOW_CODES = new Set([71, 73, 75, 77, 85, 86]);
  const MOBILE_MQ = window.matchMedia('(max-width: 980px)');
  const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const COMFORT_LABELS = { 1: '舒适', 2: '较舒适', 3: '拥挤' };

  const ICONS = {
    refresh:
      '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.34 6.34"/><path d="M20 4v7h-7"/></svg>',
    swap:
      '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h14"/><path d="m14 4 4 4-4 4"/><path d="M20 16H6"/><path d="m10 12-4 4 4 4"/></svg>',
    arrowRight:
      '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></svg>',
    chevronRight:
      '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>',
    chevronLeft:
      '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>',
    close:
      '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
    bolt:
      '<svg class="ico" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13 2 4.5 13.2H11L9.7 22l8.8-11.6H12L13 2z"/></svg>',
    pin:
      '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s7-5.2 7-11a7 7 0 1 0-14 0c0 5.8 7 11 7 11z"/><circle cx="12" cy="10" r="2.6"/></svg>',
    wheelchair:
      '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12.5" cy="4.2" r="1.9" fill="currentColor" stroke="none"/><path d="M11.5 8v6h4.6l2.3 5"/><path d="M11.5 11h4"/><circle cx="9" cy="17.4" r="4.1"/></svg>',
    weatherCloud:
      '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 18h10a4 4 0 0 0 .8-7.92A5.5 5.5 0 0 0 7.2 8.6 4.7 4.7 0 0 0 7 18z"/></svg>',
    weatherRain:
      '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 15h10a4 4 0 0 0 .8-7.92A5.5 5.5 0 0 0 7.2 5.6 4.7 4.7 0 0 0 7 15z"/><path d="M8 18.5l-1 2.2M12 18.5l-1 2.2M16 18.5l-1 2.2"/></svg>',
  };

  /** key: `${routeId}|${direction}|${stopId}` -> { board, payload, fetchedAt, error, inflight } */
  const etaStore = new Map();

  const state = {
    view: 'loading',
    home: {
      dirs: {}, // cardId -> '0' | '1'，首页卡片当前展示的方向
      refreshing: false,
      lastSuccessAt: 0,
      loadedOnce: false,
      notice: null,
    },
    route: {
      routeId: null,
      dir: null,
      selectedStopId: null,
      panelToken: 0,
      refreshing: false,
    },
    weather: {
      hasData: false,
      raining: false,
      fetchedAt: 0,
      error: null,
      inflight: null,
    },
  };

  let relayIndex = 0;
  const relayCooldownUntil = new Map();
  let toastTimer = 0;

  /* ------------------------------------------------------------------ */
  /* 通用工具                                                            */
  /* ------------------------------------------------------------------ */

  function hexToRgb(hex) {
    const clean = String(hex || '').replace('#', '');
    const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
    const num = parseInt(full, 16);
    if (!Number.isFinite(num)) return '79, 224, 207';
    return `${(num >> 16) & 255}, ${(num >> 8) & 255}, ${num & 255}`;
  }

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[ch]));
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function formatClock(date) {
    return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
  }

  function fullDateCN(date) {
    return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 · ${WEEKDAYS[date.getDay()]}`;
  }

  function dateCN(date) {
    return `${date.getMonth() + 1}月${date.getDate()}日 ${WEEKDAYS[date.getDay()]}`;
  }

  function hasValue(value) {
    return value !== undefined && value !== null && value !== '';
  }

  function toNumber(value) {
    if (!hasValue(value)) return null;
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
  }

  function normalizePlate(value) {
    return String(value == null ? '' : value).replace(/\s*无障碍\s*$/, '').trim();
  }

  function isBarrierFree(plate, flag) {
    return flag === true || flag === 'true' || flag === 1 || flag === '1' || /无障碍/.test(String(plate || ''));
  }

  function formatDistance(meters) {
    if (meters == null) return '';
    if (meters < 1000) return `${Math.max(0, Math.round(meters))} 米`;
    return `${(meters / 1000).toFixed(1).replace(/\.0$/, '')} 公里`;
  }

  function etaKey(routeId, dir, stopId) {
    return `${routeId}|${dir}|${stopId}`;
  }

  function routeHash(routeId, dir, stopId) {
    const params = new URLSearchParams();
    params.set('dir', String(dir));
    if (stopId) params.set('stop', String(stopId));
    return `#/route/${encodeURIComponent(routeId)}?${params.toString()}`;
  }

  function showToast(message) {
    if (!toastEl) return;
    toastEl.textContent = message;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, 3600);
  }

  function setNetStatus(kind, text) {
    const pill = document.getElementById('net-status');
    const label = document.getElementById('net-status-text');
    if (!pill || !label) return;
    pill.dataset.state = kind;
    label.textContent = text;
  }

  function updateClock(now) {
    const timeEl = document.getElementById('clock-time');
    const dateEl = document.getElementById('clock-date');
    if (timeEl) timeEl.textContent = formatClock(now);
    if (dateEl) dateEl.textContent = dateCN(now);
  }

  /* ------------------------------------------------------------------ */
  /* 请求与缓存                                                          */
  /* ------------------------------------------------------------------ */

  function parseJsonLoose(text) {
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch (_) {
      /* 个别转发服务会在 JSON 外包裹文字，下面兜底截取 */
    }
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(text.slice(start, end + 1));
      } catch (_) {
        return null;
      }
    }
    return null;
  }

  function apiErrorMessage(json) {
    if (json && typeof json.errCode === 'number') return json.errMsg || `接口返回错误（${json.errCode}）`;
    if (json && json.retCode !== undefined) return json.retMsg || '实时数据服务拒绝了请求';
    if (json && (json.code || json.status)) return json.readableMessage || json.message || '实时数据转发失败';
    return '返回数据格式异常';
  }

  function isRelaySideApiError(json) {
    if (!json || typeof json.errCode !== 'number') return true;
    if (json.errCode === 0) return false;
    return /超过阈值|限流|频繁|forbidden|禁止/i.test(String(json.errMsg || ''));
  }

  async function fetchJsonOnce(url, timeoutMs, externalSignal) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(800, timeoutMs));
    const onExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) controller.abort();
      else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
    try {
      // 只用最普通的跨域 GET：不自定义请求头、不用 cache:no-store，避免触发 CORS 预检。
      const res = await fetch(url, { method: 'GET', mode: 'cors', credentials: 'omit', signal: controller.signal });
      if (!res.ok) {
        const error = new Error(res.status === 429 ? '转发通道限流' : `转发通道返回 ${res.status}`);
        error.relayFailure = true;
        throw error;
      }
      const text = await res.text();
      const json = parseJsonLoose(text);
      if (!json || typeof json !== 'object' || Array.isArray(json)) {
        const error = new Error('返回数据格式异常');
        error.relayFailure = true;
        throw error;
      }
      return json;
    } catch (err) {
      if (externalSignal && externalSignal.aborted) {
        const aborted = new Error('已取消');
        aborted.aborted = true;
        throw aborted;
      }
      if (err && err.name === 'AbortError') {
        const error = new Error('请求超时');
        error.relayFailure = true;
        throw error;
      }
      if (err instanceof TypeError) {
        const error = new Error('网络连接失败');
        error.relayFailure = true;
        throw error;
      }
      throw err;
    } finally {
      clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }

  function resetRelays() {
    relayIndex = 0;
    relayCooldownUntil.clear();
  }

  async function requestViaRelayPool(target, isUsable, getReason, errorPrefix = '实时数据通道暂时不可用') {
    const deadline = Date.now() + RELAY_TOTAL_BUDGET_MS;
    const order = RELAYS.map((_, offset) => (relayIndex + offset) % RELAYS.length);
    const now = Date.now();
    const ready = order.filter((index) => (relayCooldownUntil.get(RELAYS[index].id) || 0) <= now);
    const pool = ready.length ? ready : order;
    let lastReason = '';

    for (let start = 0; start < pool.length; start += RELAY_BATCH_SIZE) {
      const remaining = deadline - Date.now();
      if (remaining < 700) break;
      const batch = pool.slice(start, start + RELAY_BATCH_SIZE);
      const batchController = new AbortController();
      const timeoutMs = Math.min(RELAY_BATCH_TIMEOUT_MS, remaining);
      const attempts = batch.map((index) => {
        const relay = RELAYS[index];
        return (async () => {
          try {
            const json = await fetchJsonOnce(relay.build(target), timeoutMs, batchController.signal);
            if (isUsable(json)) return { ok: true, index, relay, json };
            return { ok: false, index, relay, reason: getReason ? getReason(json) : '返回数据格式异常' };
          } catch (err) {
            if (err && err.aborted) return { ok: false, aborted: true, index, relay, reason: '已取消' };
            return { ok: false, index, relay, reason: (err && err.message) || '请求失败' };
          }
        })();
      });
      const winner = await new Promise((resolve) => {
        let pending = attempts.length;
        let settled = false;
        attempts.forEach((attempt) => {
          attempt.then((result) => {
            if (settled) return;
            if (result.ok) {
              settled = true;
              batchController.abort();
              resolve(result);
              return;
            }
            if (result.aborted) return;
            relayCooldownUntil.set(result.relay.id, Date.now() + RELAY_COOLDOWN_MS);
            lastReason = result.reason || lastReason;
            pending -= 1;
            if (pending <= 0) resolve(null);
          });
        });
      });
      if (winner) {
        relayIndex = winner.index;
        relayCooldownUntil.delete(winner.relay.id);
        return winner.json;
      }
    }

    throw new Error(lastReason ? `${errorPrefix}（${lastReason}）` : errorPrefix);
  }

  async function requestEta(route, dir, stopId) {
    const dirData = route.directions[dir];
    const stop = dirData && dirData.stops.find((item) => item.id === String(stopId));
    if (!stop) throw new Error('未找到该站点');

    const params = {
      lineId: route.id,
      lineName: route.name,
      stopId: stop.id,
      stopName: stop.name,
      direction: String(dir),
      cityCode: CITY_CODE,
      _t: String(Date.now()),
    };
    const target = `${API_BASE}/traffic/v1/getbusstoparrivedetails?${new URLSearchParams(params).toString()}`;

    if (DIRECT_MODE) {
      const json = await fetchJsonOnce(target, 12000);
      if (json.retCode !== undefined && json.retCode !== 0) throw new Error(apiErrorMessage(json));
      if (typeof json.errCode === 'number' && json.errCode !== 0) throw new Error(apiErrorMessage(json));
      return json.data && typeof json.data === 'object' ? json.data : {};
    }

    const json = await requestViaRelayPool(
      target,
      (item) => !!item && typeof item.errCode === 'number' && (item.errCode === 0 || !isRelaySideApiError(item)),
      (item) => apiErrorMessage(item),
      '实时数据通道暂时不可用'
    );
    if (typeof json.errCode === 'number' && json.errCode !== 0) {
      // 上游接口明确返回了业务错误（参数、城市码等），换转发通道也无济于事。
      throw new Error(apiErrorMessage(json));
    }
    return json.data && typeof json.data === 'object' ? json.data : {};
  }

  /* ------------------------------------------------------------------ */
  /* 天气（只看是否在下雨）                                              */
  /* ------------------------------------------------------------------ */

  function isRainingNow(payload) {
    const cur = payload && payload.current;
    if (!cur || typeof cur !== 'object') return null;
    const toNum = (value) => {
      if (value === null || value === undefined || value === '') return null;
      const num = Number(value);
      return Number.isFinite(num) ? num : null;
    };
    const code = toNum(cur.weather_code);
    const precipitation = toNum(cur.precipitation);
    const rain = toNum(cur.rain);
    const showers = toNum(cur.showers);
    if ((rain !== null && rain > 0) || (showers !== null && showers > 0)) return true;
    if (code !== null && WEATHER_RAIN_CODES.has(code)) return true;
    if (code !== null && WEATHER_SNOW_CODES.has(code)) return false;
    if (precipitation !== null && precipitation > 0) return true;
    return false;
  }

  async function requestWeather() {
    try {
      const json = await fetchJsonOnce(WEATHER_URL, 5000);
      if (json && json.current && typeof json.current === 'object') return json;
    } catch (_) {
      /* 直连失败（如被 Cloudflare 验证或网络不通）时改走转发池 */
    }

    return requestViaRelayPool(
      WEATHER_URL,
      (item) => !!(item && item.current && typeof item.current === 'object'),
      () => '天气数据格式异常',
      '天气服务暂时不可用'
    );
  }

  function initRainLayer() {
    const layer = document.getElementById('rain-layer');
    if (!layer || layer.childElementCount) return;
    let html = '';
    for (let i = 0; i < 64; i += 1) {
      const x = (-4 + Math.random() * 108).toFixed(2);
      const delay = (-Math.random() * 2.2).toFixed(2);
      const dur = (0.75 + Math.random() * 0.8).toFixed(2);
      const len = (14 + Math.random() * 24).toFixed(0);
      const op = (0.25 + Math.random() * 0.5).toFixed(2);
      html += `<i class="rain-drop" style="--x:${x}vw;--delay:${delay}s;--dur:${dur}s;--len:${len}px;--op:${op}"></i>`;
    }
    layer.innerHTML = html;
  }

  function applyWeatherUI() {
    const pill = document.getElementById('weather-pill');
    const longEl = document.getElementById('weather-long');
    const shortEl = document.getElementById('weather-short');
    const iconEl = document.getElementById('weather-icon');
    const w = state.weather;
    let stateName = 'loading';
    let longText = '天气获取中';
    let shortText = '天气…';
    let icon = ICONS.weatherCloud;
    if (w.hasData) {
      if (w.raining) {
        stateName = 'rain';
        longText = '正在下雨';
        shortText = '下雨';
        icon = ICONS.weatherRain;
      } else {
        stateName = 'dry';
        longText = '没有下雨';
        shortText = '无雨';
      }
    } else if (w.error && !w.inflight) {
      stateName = 'error';
      longText = '天气未知';
      shortText = '天气未知';
    }
    if (pill) {
      pill.dataset.state = stateName;
      if (w.error && w.hasData) pill.title = '天气更新失败，沿用上次结果';
      else if (stateName === 'error') pill.title = '天气服务暂时不可用';
      else pill.title = '上海长风公园附近是否下雨';
      pill.setAttribute('aria-label', `长风公园附近天气：${longText}`);
    }
    if (longEl) longEl.textContent = longText;
    if (shortEl) shortEl.textContent = shortText;
    if (iconEl) iconEl.innerHTML = icon;
    document.body.classList.toggle('is-raining', !!(w.hasData && w.raining));
  }

  function loadWeather({ force = false } = {}) {
    const w = state.weather;
    const fresh = w.hasData && !w.error && Date.now() - w.fetchedAt < WEATHER_TTL_MS;
    if (!force && fresh) return Promise.resolve(w);
    if (w.inflight) return w.inflight;
    const promise = (async () => {
      try {
        const payload = await requestWeather();
        const raining = isRainingNow(payload);
        if (raining === null) throw new Error('天气数据格式异常');
        w.raining = raining;
        w.hasData = true;
        w.fetchedAt = Date.now();
        w.error = null;
        w.inflight = null;
        applyWeatherUI();
        return w;
      } catch (err) {
        w.error = { message: (err && err.message) || '天气获取失败', at: Date.now() };
        w.inflight = null;
        applyWeatherUI();
        throw err;
      }
    })();
    w.inflight = promise;
    applyWeatherUI();
    return promise;
  }

  function buildBoard(payload, now) {
    const info = payload && payload.stopArriveInfo && typeof payload.stopArriveInfo === 'object' ? payload.stopArriveInfo : {};
    const sched = payload && payload.dispatchCarSchedule && typeof payload.dispatchCarSchedule === 'object' ? payload.dispatchCarSchedule : {};

    const incoming = [];
    const addIncoming = (minutesRaw, stopsRaw, distanceRaw, plateRaw, barrierRaw, comfortRaw) => {
      if (!hasValue(minutesRaw)) return;
      const minutes = toNumber(minutesRaw);
      if (minutes === null) return;
      incoming.push({
        kind: 'arriving',
        minutes: Math.max(0, Math.round(minutes)),
        stops: toNumber(stopsRaw),
        distance: toNumber(distanceRaw),
        plate: normalizePlate(plateRaw),
        barrierFree: isBarrierFree(plateRaw, barrierRaw),
        comfort: toNumber(comfortRaw),
      });
    };

    addIncoming(
      info.currentBusArriveTime,
      info.currentBusStopCount,
      info.currentBusDistance,
      info.currentLicensePlate,
      info.currentBarrierFree,
      info.currentBusComfort
    );
    addIncoming(
      info.nextBusArriveTime,
      info.nextBusStopCount,
      info.nextBusDistance,
      info.nextLicensePlate,
      info.nextBarrierFree,
      null
    );
    incoming.sort((a, b) => a.minutes - b.minutes);

    const dispatchCars = Array.isArray(sched.dispatchCars)
      ? sched.dispatchCars.filter((car) => car && hasValue(car.time))
      : [];

    const slots = incoming.slice(0, 2);
    const hasArriving = slots.length > 0;
    for (const car of dispatchCars) {
      if (slots.length >= 2) break;
      const countdown = String(car.countdown || '');
      if (/已发车|已过|已离开|已结束|停运/.test(countdown)) continue;
      slots.push({
        kind: 'departing',
        time: String(car.time),
        countdown,
        plate: normalizePlate(car.vehicle),
      });
    }
    while (slots.length < 2) slots.push({ kind: 'empty' });

    return {
      slots,
      scheduleMsg: String(sched.scheduleMsg || '').trim(),
      scheduleMsgShort: String(sched.scheduleMsgShort || '').trim(),
      dispatchCars,
      hasArriving,
      fetchedAt: now,
    };
  }

  function loadEta(route, dir, stopId, { force = false } = {}) {
    const key = etaKey(route.id, dir, stopId);
    const prev = etaStore.get(key);
    const isFresh = !!(prev && prev.board && !prev.error && Date.now() - prev.fetchedAt < CACHE_TTL_MS);
    if (!force && isFresh) return Promise.resolve(prev);
    if (prev && prev.inflight) return prev.inflight;

    const promise = (async () => {
      try {
        const payload = await requestEta(route, dir, stopId);
        const now = Date.now();
        const board = buildBoard(payload, now);
        const record = { board, payload, fetchedAt: now, error: null, inflight: null };
        etaStore.set(key, record);
        return record;
      } catch (err) {
        const current = etaStore.get(key) || prev || {};
        const message = err && err.message ? err.message : '请求失败';
        const record = {
          board: current.board || null,
          payload: current.payload || null,
          fetchedAt: current.fetchedAt || 0,
          error: { message, at: Date.now() },
          inflight: null,
        };
        etaStore.set(key, record);
        const wrapped = new Error(message);
        wrapped.record = record;
        throw wrapped;
      }
    })();

    etaStore.set(
      key,
      prev
        ? { ...prev, inflight: promise }
        : { board: null, payload: null, fetchedAt: 0, error: null, inflight: promise }
    );
    return promise;
  }

  /* ------------------------------------------------------------------ */
  /* 到站展示组件                                                        */
  /* ------------------------------------------------------------------ */

  function renderSkeletonSlot(index) {
    const label = index === 0 ? '第一班' : '第二班';
    return `<div class="arrival is-skeleton" aria-hidden="true">
      <div class="arrival-head"><span class="arrival-label">${label}</span><span class="tag tag-none">获取中</span></div>
      <div class="arrival-time"><span class="skeleton sk-num"></span></div>
      <div class="arrival-detail"><span class="skeleton sk-line"></span></div>
      <div class="arrival-vehicle"><span class="skeleton sk-plate"></span></div>
    </div>`;
  }

  function renderSlot(slot, index, emptyText) {
    const label = index === 0 ? '第一班' : '第二班';

    if (slot.kind === 'arriving') {
      const soon = slot.minutes <= 0;
      const details = [];
      if (slot.stops !== null) details.push(`<span class="stops-pill">还有 ${slot.stops} 站</span>`);
      if (slot.distance !== null) details.push(`<span class="distance">${esc(formatDistance(slot.distance))}</span>`);
      const detailHtml = details.length
        ? details.join('<span class="sep-dot">·</span>')
        : '<span class="muted">车辆在途</span>';
      const vehicleHtml = [
        slot.plate ? `<span class="plate">${esc(slot.plate)}</span>` : '',
        slot.barrierFree ? `<span class="chip chip-access">${ICONS.wheelchair}无障碍</span>` : '',
        slot.comfort && COMFORT_LABELS[slot.comfort]
          ? `<span class="chip chip-comfort">${COMFORT_LABELS[slot.comfort]}</span>`
          : '',
      ].join('');
      return `<div class="arrival is-arriving${soon ? ' is-soon' : ''}">
        <div class="arrival-head"><span class="arrival-label">${label}</span><span class="tag tag-live">预计到站</span></div>
        <div class="arrival-time">${
          soon
            ? '<span class="num num-text">即将</span><span class="unit">到站</span>'
            : `<span class="num">${slot.minutes}</span><span class="unit">分钟</span>`
        }</div>
        <div class="arrival-detail">${detailHtml}</div>
        <div class="arrival-vehicle">${vehicleHtml}</div>
      </div>`;
    }

    if (slot.kind === 'departing') {
      const countdown = slot.countdown || '等待发车';
      return `<div class="arrival is-departing">
        <div class="arrival-head"><span class="arrival-label">${label}</span><span class="tag tag-wait">首站待发</span></div>
        <div class="arrival-time"><span class="num">${esc(slot.time)}</span><span class="unit">发车</span></div>
        <div class="arrival-detail"><span class="muted">首站计划</span><span class="sep-dot">·</span><span>${esc(countdown)}</span></div>
        <div class="arrival-vehicle">${slot.plate ? `<span class="plate">${esc(slot.plate)}</span>` : ''}</div>
      </div>`;
    }

    return `<div class="arrival is-empty">
      <div class="arrival-head"><span class="arrival-label">${label}</span><span class="tag tag-none">暂无</span></div>
      <div class="arrival-time"><span class="num">—</span></div>
      <div class="arrival-detail"><span class="muted">${esc(emptyText || '暂无实时信息')}</span></div>
      <div class="arrival-vehicle"></div>
    </div>`;
  }

  function renderArrivals(record, opts = {}) {
    const { loading = false, errorText = '' } = opts;

    if (loading) {
      return `<div class="arrival-grid" aria-busy="true">${renderSkeletonSlot(0)}${renderSkeletonSlot(1)}</div>`;
    }

    if (!record || !record.board) {
      const msg = errorText || (record && record.error && record.error.message) || '暂无实时数据';
      return `<div class="arrival-grid">${renderSlot({ kind: 'empty' }, 0, msg)}${renderSlot({ kind: 'empty' }, 1, '暂无后续班次')}</div>`;
    }

    const board = record.board;
    const slotsHtml = board.slots
      .map((slot, index) => {
        const prevFilled = index > 0 && board.slots[index - 1].kind !== 'empty';
        return renderSlot(slot, index, prevFilled ? '暂无后续班次' : '暂无实时到站信息');
      })
      .join('');

    let note = '';
    let noteClass = '';
    const allEmpty = board.slots.every((slot) => slot.kind === 'empty');
    if (record.error) {
      note = `更新失败，当前显示 ${formatClock(new Date(record.fetchedAt))} 的数据`;
      noteClass = ' is-warn';
    } else if (!board.hasArriving) {
      if (board.scheduleMsg === '暂无实时数据') note = '暂无实时数据，车辆可能尚未发车';
      else if (board.scheduleMsg) note = board.scheduleMsg;
      else if (allEmpty) note = '暂无实时到站信息，车辆可能尚未发车';
    }

    return `<div class="arrival-grid">${slotsHtml}</div>${note ? `<p class="arrival-note${noteClass}">${esc(note)}</p>` : ''}`;
  }

  function slotAria(slot) {
    if (slot.kind === 'arriving') {
      const head = slot.minutes <= 0 ? '即将到站' : `还有${slot.minutes}分钟`;
      const stops = slot.stops !== null ? `，还有${slot.stops}站` : '';
      const plate = slot.plate ? `，车牌${slot.plate}` : '';
      return `${head}${stops}${plate}`;
    }
    if (slot.kind === 'departing') {
      return `首站待发，${slot.time}发车${slot.countdown ? `，${slot.countdown}` : ''}`;
    }
    return '暂无实时信息';
  }

  function cardAriaLabel(card, record) {
    const route = card.route;
    const ctx = getHomeContext(card);
    const base = `${route.name}，本站${ctx.stop.name}，开往${ctx.toward}方向${ctx.isReversed ? '（反方向）' : ''}`;
    if (record && record.board) {
      const pair = record.board.slots.map((slot, index) => `${index === 0 ? '第一班' : '第二班'}${slotAria(slot)}`);
      const stale = record.error ? '，数据可能不是最新' : '';
      return `${base}。${pair.join('，')}${stale}。查看全线`;
    }
    if (record && record.error) return `${base}。实时数据暂时获取失败。查看全线`;
    return `${base}。正在获取实时到站信息。查看全线`;
  }

  /* ------------------------------------------------------------------ */
  /* 首页                                                                */
  /* ------------------------------------------------------------------ */

  function badgeHtml(route) {
    const label = route.short || route.name;
    if (label.length > 3) {
      const splitAt = label.startsWith('普陀') && label.length > 4 ? 2 : Math.ceil(label.length / 2);
      return `<span class="route-badge is-long"><span class="route-badge-text">${esc(label.slice(0, splitAt))}<br>${esc(label.slice(splitAt))}</span></span>`;
    }
    return `<span class="route-badge"><span class="route-badge-num">${esc(label)}</span><span class="route-badge-unit">路</span></span>`;
  }

  function getHomeContext(card) {
    const route = card.route;
    const wanted = state.home.dirs[card.id];
    let dir = wanted === '0' || wanted === '1' ? wanted : card.direction;
    let dirData = route.directions[dir];
    let stop = dirData ? dirData.stops.find((item) => item.name === card.stopName) : null;
    if (!stop) {
      dir = card.direction;
      dirData = route.directions[dir];
      const configuredStopId = card.stopId != null ? String(card.stopId) : '';
      stop =
        (configuredStopId && dirData.stops.find((item) => item.id === configuredStopId)) ||
        dirData.stops.find((item) => item.name === card.stopName) ||
        dirData.stops[0];
    }
    const isReversed = dir !== card.direction;
    const toward = isReversed ? dirData.destination : card.toward;
    return { dir, dirData, stop, isReversed, toward };
  }

  function getHomeRecord(card) {
    const ctx = getHomeContext(card);
    return etaStore.get(etaKey(card.routeId, ctx.dir, ctx.stop.id)) || null;
  }

  function homeCardHtml(card) {
    const route = card.route;
    const ctx = getHomeContext(card);
    const rgb = ACCENT_RGB[route.id];
    const record = getHomeRecord(card);
    const loading = !record || (!record.board && !record.error);
    return `<article class="route-card${ctx.isReversed ? ' is-reversed' : ''}" data-card="${esc(card.id)}" style="--accent:${route.accent};--accent-rgb:${rgb}">
      <a class="route-open" href="${routeHash(route.id, ctx.dir, ctx.stop.id)}" aria-label="${esc(cardAriaLabel(card, record))}"><span class="sr-only">查看${esc(route.name)}全线</span></a>
      <div class="route-main">
        ${badgeHtml(route)}
        <div class="route-info">
          <h2 class="sr-only">${esc(route.name)}</h2>
          <p class="route-toward"><span class="toward-icon" aria-hidden="true">→</span>开往 <strong>${esc(ctx.toward)}</strong><span class="toward-suffix">方向</span></p>
          <p class="route-home-stop"><span class="stop-pin" aria-hidden="true">${ICONS.pin}</span>本站 <strong>${esc(ctx.stop.name)}</strong></p>
          <p class="route-order"><span class="fastest-chip" hidden>${ICONS.bolt}最快到站</span><span class="reverse-chip"${ctx.isReversed ? '' : ' hidden'}>反方向</span></p>
        </div>
        <button class="dir-toggle${ctx.isReversed ? ' is-reversed' : ''}" type="button" data-card="${esc(card.id)}" aria-pressed="${ctx.isReversed}" aria-label="切换${esc(route.name)}（${esc(ctx.stop.name)}）方向，当前开往${esc(ctx.toward)}" title="${ctx.isReversed ? '切回原方向' : '切换到反方向'}">
          <span class="dir-toggle-icon" aria-hidden="true">${ICONS.swap}</span><span class="dir-toggle-text">换向</span>
        </button>
      </div>
      <div class="arrivals" data-arrivals>${renderArrivals(record, { loading })}</div>
      <div class="route-aside">
        <div class="route-hours"><span><small>首班</small><b>${esc(ctx.dirData.first)}</b></span><span><small>末班</small><b>${esc(ctx.dirData.last)}</b></span></div>
        <span class="route-more">查看全线<span class="route-more-count">${ctx.dirData.stops.length} 站</span>${ICONS.chevronRight}</span>
      </div>
    </article>`;
  }

  function computeFastest() {
    let best = null;
    for (const card of HOME_CARDS) {
      const record = getHomeRecord(card);
      if (!record || !record.board) continue;
      for (const slot of record.board.slots) {
        if (slot.kind !== 'arriving') continue;
        if (!best || slot.minutes < best.minutes) {
          best = { cardId: card.id, routeId: card.routeId, name: card.route.name, minutes: slot.minutes };
        }
      }
    }
    return best;
  }

  function renderFastestHtml(fastest) {
    if (fastest) {
      const value = fastest.minutes <= 0 ? '即将到站' : `约 ${fastest.minutes} 分钟`;
      return `<p class="fastest-eyebrow"><span class="pulse-dot" aria-hidden="true"></span>最快到站</p><p class="fastest-value"><strong>${esc(fastest.name)}</strong><span>${value}</span></p>`;
    }
    let hasAnyBoard = false;
    let anyError = false;
    for (const card of HOME_CARDS) {
      const record = getHomeRecord(card);
      if (record && record.board) hasAnyBoard = true;
      if (record && record.error) anyError = true;
    }
    const loading = (state.home.refreshing && !hasAnyBoard) || (!state.home.loadedOnce && !hasAnyBoard && !anyError);
    const text = loading ? '正在获取实时数据…' : anyError ? '暂未获取到实时数据' : '当前没有在途车辆';
    return `<p class="fastest-eyebrow">最快到站</p><p class="fastest-value is-empty"><span>${text}</span></p>`;
  }

  function updateHomeCard(cardData) {
    const cardEl = document.querySelector(`.route-card[data-card="${cardData.id}"]`);
    if (!cardEl) return;
    const route = cardData.route;
    const ctx = getHomeContext(cardData);
    const record = getHomeRecord(cardData);
    const loading = !record || (!record.board && !record.error);
    const arrivalsEl = cardEl.querySelector('[data-arrivals]');
    if (arrivalsEl) arrivalsEl.innerHTML = renderArrivals(record, { loading });
    cardEl.classList.toggle('is-updating', !!(record && record.inflight));
    cardEl.classList.toggle('is-reversed', ctx.isReversed);

    const openLink = cardEl.querySelector('.route-open');
    if (openLink) {
      openLink.setAttribute('href', routeHash(route.id, ctx.dir, ctx.stop.id));
      openLink.setAttribute('aria-label', cardAriaLabel(cardData, record));
    }
    const towardEl = cardEl.querySelector('.route-toward strong');
    if (towardEl) towardEl.textContent = ctx.toward;
    const stopEl = cardEl.querySelector('.route-home-stop strong');
    if (stopEl) stopEl.textContent = ctx.stop.name;
    const reverseChip = cardEl.querySelector('.reverse-chip');
    if (reverseChip) reverseChip.hidden = !ctx.isReversed;

    const toggle = cardEl.querySelector('.dir-toggle');
    if (toggle) {
      toggle.classList.toggle('is-reversed', ctx.isReversed);
      toggle.classList.toggle('is-busy', !!(record && record.inflight));
      toggle.setAttribute('aria-pressed', ctx.isReversed ? 'true' : 'false');
      toggle.setAttribute('aria-label', `切换${route.name}（${ctx.stop.name}）方向，当前开往${ctx.toward}`);
      toggle.setAttribute('title', ctx.isReversed ? '切回原方向' : '切换到反方向');
    }
    const hourEls = cardEl.querySelectorAll('.route-hours b');
    if (hourEls.length >= 2) {
      hourEls[0].textContent = ctx.dirData.first;
      hourEls[1].textContent = ctx.dirData.last;
    }
    const countEl = cardEl.querySelector('.route-more-count');
    if (countEl) countEl.textContent = `${ctx.dirData.stops.length} 站`;
  }

  function updateHomeFastest() {
    const fastest = computeFastest();
    const heroEl = document.getElementById('hero-fastest');
    if (heroEl) heroEl.innerHTML = renderFastestHtml(fastest);
    for (const cardData of HOME_CARDS) {
      const cardEl = document.querySelector(`.route-card[data-card="${cardData.id}"]`);
      if (!cardEl) continue;
      const isFastest = !!(fastest && fastest.cardId === cardData.id);
      cardEl.classList.toggle('is-fastest', isFastest);
      const chip = cardEl.querySelector('.fastest-chip');
      if (chip) chip.hidden = !isFastest;
    }
  }

  function updateHomeNotice() {
    const el = document.getElementById('home-notice');
    if (!el) return;
    const notice = state.home.notice;
    if (!notice) {
      el.hidden = true;
      el.innerHTML = '';
      el.className = 'notice';
      return;
    }
    el.hidden = false;
    el.className = `notice${notice.type === 'error' ? ' is-error' : ''}`;
    el.innerHTML = `<strong>${esc(notice.title)}</strong><span>${esc(notice.text)}</span>`;
  }

  function updateHomeMeta() {
    const updatedEl = document.getElementById('board-updated');
    if (updatedEl) {
      if (state.home.lastSuccessAt) updatedEl.textContent = `更新于 ${formatClock(new Date(state.home.lastSuccessAt))}`;
      else if (state.home.refreshing) updatedEl.textContent = '正在获取实时数据…';
      else if (state.home.loadedOnce) updatedEl.textContent = '暂未获取到数据';
    }
  }

  function syncHomeFromStore() {
    for (const card of HOME_CARDS) updateHomeCard(card);
    updateHomeFastest();
    updateHomeNotice();
    updateHomeMeta();
  }

  function renderHome() {
    state.view = 'home';
    state.route.panelToken += 1;
    state.route.refreshing = false;
    state.route.selectedStopId = null;
    document.body.classList.remove('sheet-open');
    document.title = '长风站牌 · 久事公交实时到站';

    mainEl.innerHTML = `<section class="view-home" aria-labelledby="home-title">
      <div class="hero">
        <div class="hero-copy">
          <p class="eyebrow">SHANGHAI JIUSHI BUS · LIVE BOARD</p>
          <h1 id="home-title">长风片区<span>实时站牌</span></h1>
          <p class="hero-sub">桂巷新村 · 长风公园 · 枣阳路桐柏路<span class="dot-sep">/</span>${ROUTES.length} 条线路 · ${HOME_CARDS.length} 个站牌，点卡片上的换向箭头可看同一站的反方向</p>
        </div>
        <div class="hero-side">
          <div class="fastest-card" id="hero-fastest" aria-live="polite">${renderFastestHtml(computeFastest())}</div>
          <button class="refresh-btn" id="home-refresh" type="button">${ICONS.refresh}<span>刷新</span></button>
        </div>
      </div>
      <div id="home-notice" class="notice" hidden></div>
      <div class="board" role="region" aria-label="实时到站大屏">
        <div class="board-head">
          <div class="board-head-left"><span class="board-led" aria-hidden="true"></span><span>电子站牌</span><span class="board-sep" aria-hidden="true"></span><span class="is-muted" id="board-date">${esc(fullDateCN(new Date()))}</span></div>
          <div class="board-head-right"><span class="board-updated" id="board-updated">正在获取实时数据…</span><span class="board-refresh-count">打开时获取 · 点刷新更新</span></div>
        </div>
        <div class="board-hint">
          <span><i class="legend-dot legend-live" aria-hidden="true"></i>预计到站：车辆已在途，时间为到本站的预测</span>
          <span><i class="legend-dot legend-wait" aria-hidden="true"></i>首站待发：首站计划发车，并非本站到站时间</span>
        </div>
        <div class="route-list" id="home-route-list">${HOME_CARDS.map(homeCardHtml).join('')}</div>
        <div class="board-foot">
          <span>数据来源：上海随申行开放接口（久事公交实时数据）</span>
          <span>点击任意线路查看全线 · 需要更新时点“刷新”</span>
        </div>
      </div>
    </section>`;

    const refreshBtn = document.getElementById('home-refresh');
    if (refreshBtn) refreshBtn.addEventListener('click', () => refreshHome({ force: true, manual: true }));

    const routeList = document.getElementById('home-route-list');
    if (routeList) {
      routeList.addEventListener('click', (event) => {
        const btn = event.target.closest('.dir-toggle');
        if (!btn) return;
        event.preventDefault();
        void toggleHomeDirection(btn.dataset.card);
      });
    }

    syncHomeFromStore();
    void refreshHome({ force: false });
  }

  async function toggleHomeDirection(cardId) {
    if (state.view !== 'home') return;
    const card = HOME_CARD_BY_ID[cardId];
    if (!card) return;
    const route = card.route;
    const cur = getHomeContext(card);
    const nextDir = cur.dir === '0' ? '1' : '0';
    const nextData = route.directions[nextDir];
    const nextStop = nextData && nextData.stops.find((item) => item.name === card.stopName);
    if (!nextStop) {
      showToast('反方向没有找到同一站点');
      return;
    }

    state.home.dirs[card.id] = nextDir;
    updateHomeCard(card);
    updateHomeFastest();
    if (!state.home.refreshing) setNetStatus('loading', '获取中');

    const task = loadEta(route, nextDir, nextStop.id, { force: false });
    updateHomeCard(card);
    try {
      await task;
      if (state.view === 'home') {
        updateHomeCard(card);
        updateHomeFastest();
        if (!state.home.refreshing) setNetStatus('live', '实时');
      }
    } catch (err) {
      if (state.view === 'home') {
        updateHomeCard(card);
        updateHomeFastest();
        const record = etaStore.get(etaKey(route.id, nextDir, nextStop.id));
        if (!state.home.refreshing) setNetStatus(record && record.board ? 'partial' : 'error', record && record.board ? '部分延迟' : '更新失败');
      }
      showToast('反方向实时数据获取失败，请稍后重试');
    }
  }

  async function refreshHome({ force = false, manual = false } = {}) {
    if (state.view !== 'home' || state.home.refreshing) return;
    state.home.refreshing = true;
    if (manual) resetRelays();
    void loadWeather({ force: manual || force }).catch(() => {});

    const btn = document.getElementById('home-refresh');
    if (btn) {
      btn.classList.add('is-busy');
      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
    }
    setNetStatus('loading', state.home.lastSuccessAt ? '刷新中' : '连接中');
    updateHomeMeta();

    const results = await Promise.allSettled(
      HOME_CARDS.map((card) => {
        const ctx = getHomeContext(card);
        return loadEta(card.route, ctx.dir, ctx.stop.id, { force });
      })
    );

    state.home.refreshing = false;
    if (btn) {
      btn.classList.remove('is-busy');
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
    }

    const ok = results.filter((item) => item.status === 'fulfilled');
    const failed = results.filter((item) => item.status === 'rejected');

    if (ok.length) {
      state.home.lastSuccessAt = Math.max(...ok.map((item) => item.value.fetchedAt));
    }
    state.home.loadedOnce = true;
    state.home.notice = null;

    if (failed.length) {
      const reasons = [...new Set(failed.map((item) => (item.reason && item.reason.message) || '请求失败'))];
      const anyBoard = HOME_CARDS.some((card) => {
        const record = getHomeRecord(card);
        return !!(record && record.board);
      });
      const allFailed = failed.length === HOME_CARDS.length;
      state.home.notice = {
        type: allFailed ? 'error' : 'warn',
        title: allFailed ? '实时数据暂时没有取到' : `有 ${failed.length} 个站牌暂未更新`,
        text: `${reasons.slice(0, 2).join('；')}。${anyBoard ? '已保留上次成功的数据，' : ''}请点击右上角“刷新”重试。`,
      };
    }

    if (state.view === 'home') {
      if (!failed.length) setNetStatus('live', '实时');
      else if (ok.length) setNetStatus('partial', '部分延迟');
      else setNetStatus('error', '更新失败');

      syncHomeFromStore();
    }

    if (manual && failed.length && !ok.length) showToast('刷新失败，请稍后再试');
  }

  /* ------------------------------------------------------------------ */
  /* 线路详情                                                            */
  /* ------------------------------------------------------------------ */

  function parseHash() {
    const raw = location.hash.replace(/^#/, '') || '/';
    const [pathPart, queryPart = ''] = raw.split('?');
    const match = pathPart.match(/^\/route\/([^/]+)\/?$/);
    if (!match) return { name: 'home' };

    let routeId = '';
    try {
      routeId = decodeURIComponent(match[1]);
    } catch (_) {
      return { name: 'home' };
    }
    const route = ROUTE_BY_ID[routeId];
    if (!route) return { name: 'home' };

    const params = new URLSearchParams(queryPart);
    const dirParam = params.get('dir');
    const dir = dirParam === '0' || dirParam === '1' ? dirParam : route.home.direction;
    const dirData = route.directions[dir];
    const stopParam = params.get('stop');
    const stopId = stopParam && dirData.stops.some((stop) => stop.id === stopParam) ? stopParam : null;
    return { name: 'route', routeId: route.id, dir, stopId };
  }

  function currentRoute() {
    return ROUTE_BY_ID[state.route.routeId] || null;
  }

  function chooseDefaultStop(routeId, dir) {
    const route = ROUTE_BY_ID[routeId];
    if (!route) return null;
    const dirData = route.directions[dir];
    if (!dirData) return null;
    if (dir === route.home.direction && dirData.stops.some((stop) => stop.id === route.home.stopId)) {
      return route.home.stopId;
    }
    return dirData.stops.length ? dirData.stops[0].id : null;
  }

  function updateStopSelectionUI() {
    const selectedId = state.route.selectedStopId;
    document.querySelectorAll('#stop-list .stop-row').forEach((btn) => {
      const active = btn.dataset.stopId === selectedId;
      btn.classList.toggle('is-selected', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function openSheetUI() {
    if (!MOBILE_MQ.matches) return;
    const panel = document.getElementById('stop-panel');
    const backdrop = document.getElementById('sheet-backdrop');
    if (panel) panel.classList.add('is-open');
    if (backdrop) {
      backdrop.hidden = false;
      backdrop.classList.add('is-visible');
    }
    document.body.classList.add('sheet-open');
  }

  function closeSheet({ navigate = true } = {}) {
    const route = currentRoute();
    if (!route) return;
    if (navigate) {
      const target = routeHash(route.id, state.route.dir);
      if (location.hash !== target) {
        location.hash = target;
        return;
      }
    }
    state.route.panelToken += 1;
    state.route.refreshing = false;
    state.route.selectedStopId = null;
    const panel = document.getElementById('stop-panel');
    if (panel) panel.classList.remove('is-open');
    const backdrop = document.getElementById('sheet-backdrop');
    if (backdrop) {
      backdrop.classList.remove('is-visible');
      backdrop.hidden = true;
    }
    document.body.classList.remove('sheet-open');
    updateStopSelectionUI();
  }

  function selectStop(stopId, { navigate = false } = {}) {
    const route = currentRoute();
    if (!route) return;
    const dir = state.route.dir;
    const dirData = route.directions[dir];
    const stop = dirData.stops.find((item) => item.id === String(stopId));
    if (!stop) return;

    if (navigate) {
      const target = routeHash(route.id, dir, stop.id);
      if (location.hash !== target) {
        location.hash = target;
        return;
      }
    }

    state.route.selectedStopId = stop.id;
    updateStopSelectionUI();
    if (MOBILE_MQ.matches) openSheetUI();
    void loadSelectedStop({ force: false });
  }

  function renderStopPanel(record, opts = {}) {
    const panel = document.getElementById('stop-panel');
    if (!panel) return;
    const route = currentRoute();
    if (!route) return;
    const dir = state.route.dir;
    const dirData = route.directions[dir];
    const stopId = state.route.selectedStopId;
    const stop = stopId ? dirData.stops.find((item) => item.id === stopId) : null;
    if (!stop) {
      panel.innerHTML = '';
      return;
    }

    const rgb = ACCENT_RGB[route.id];
    panel.style.setProperty('--accent', route.accent);
    panel.style.setProperty('--accent-rgb', rgb);

    const busy = !!opts.busy;
    const hasBoard = !!(record && record.board);
    const loading = busy ? !hasBoard : !record || (!hasBoard && !(record && record.error));
    const errorText = opts.errorText || (record && record.error && record.error.message) || '';

    let updatedText = '正在获取实时数据…';
    if (hasBoard) updatedText = `更新于 ${formatClock(new Date(record.fetchedAt))} · 手动刷新更新`;
    else if (record && record.error && !busy) updatedText = '暂未获取到实时数据';

    const scheduleCars = hasBoard && record.board.dispatchCars ? record.board.dispatchCars : [];
    const scheduleHtml = scheduleCars.length
      ? `<section class="panel-section">
          <div class="section-head"><h3>首站发车计划</h3><span>共 ${scheduleCars.length} 班</span></div>
          <ul class="dispatch-list">${scheduleCars
            .slice(0, 5)
            .map(
              (car) => `<li>
                <span class="dispatch-time">${esc(car.time || '--:--')}</span>
                <span class="dispatch-count">${esc(car.countdown || '等待发车')}</span>
                <span class="dispatch-vehicle">${esc(normalizePlate(car.vehicle) || '—')}</span>
              </li>`
            )
            .join('')}</ul>
          <p class="section-note">以上为首站计划发车时间，车辆从首站行驶到本站还需一定时间。</p>
        </section>`
      : '';

    panel.innerHTML = `<div class="stop-panel-inner">
      <div class="sheet-grip" aria-hidden="true"></div>
      <div class="panel-top">
        <div>
          <p class="eyebrow">站点实时到站</p>
          <h2 class="panel-stop-name">${esc(stop.name)}</h2>
          <p class="panel-stop-sub"><span>${esc(route.name)}</span><span class="dir-text">· ${esc(dirData.label)}方向</span></p>
        </div>
        <button class="sheet-close" id="sheet-close" type="button" aria-label="关闭站点详情">${ICONS.close}</button>
      </div>
      <div class="panel-chips">
        <span class="chip chip-home">第 ${stop.seq} 站 / 共 ${dirData.stops.length} 站</span>
        <span class="chip chip-dir">${esc(dirData.origin)} → ${esc(dirData.destination)}</span>
      </div>
      <div class="arrivals panel-arrivals" id="panel-arrivals">${renderArrivals(record, { loading, errorText })}</div>
      <div class="panel-refresh-row">
        <span class="panel-updated" id="panel-updated">${esc(updatedText)}</span>
        <button class="text-btn${busy ? ' is-busy' : ''}" id="panel-refresh" type="button"${busy ? ' disabled' : ''}>${ICONS.refresh}<span>${busy ? '刷新中' : '刷新本站'}</span></button>
      </div>
      ${scheduleHtml}
      <section class="panel-section">
        <div class="section-head"><h3>线路信息</h3><span>${esc(route.name)}</span></div>
        <div class="about-grid">
          <div class="about-row"><span>首末班</span><b class="num">${esc(dirData.first)} – ${esc(dirData.last)}</b></div>
          <div class="about-row"><span>行驶方向</span><b>${esc(dirData.origin)} → ${esc(dirData.destination)}</b></div>
          <div class="about-row"><span>本站站序</span><b>第 ${stop.seq} 站，共 ${dirData.stops.length} 站</b></div>
        </div>
      </section>
      <p class="panel-disclaimer">到站时间为系统实时预测，受路况影响会有波动。“首站待发”展示的是首站计划发车时间；若本站不是首站，车辆从首站行驶到本站还需一定时间。</p>
    </div>`;
  }

  function updatePanelBusyUI(busy) {
    const btn = document.getElementById('panel-refresh');
    if (btn) {
      btn.classList.toggle('is-busy', busy);
      btn.disabled = busy;
      const label = btn.querySelector('span');
      if (label) label.textContent = busy ? '刷新中' : '刷新本站';
    }
    const upd = document.getElementById('panel-updated');
    if (upd && busy) upd.textContent = '正在刷新…';
  }

  async function loadSelectedStop({ force = false, manual = false } = {}) {
    if (state.view !== 'route') return;
    const route = currentRoute();
    if (!route) return;
    const dir = state.route.dir;
    const stopId = state.route.selectedStopId;
    if (!stopId) return;
    const key = etaKey(route.id, dir, stopId);
    const prev = etaStore.get(key);

    const token = ++state.route.panelToken;
    state.route.refreshing = true;
    if (manual) {
      resetRelays();
      void loadWeather({ force: true }).catch(() => {});
    }
    renderStopPanel(prev || null, { busy: true });

    try {
      const record = await loadEta(route, dir, stopId, { force });
      if (token !== state.route.panelToken || state.view !== 'route') return;
      state.route.refreshing = false;
      renderStopPanel(record);
      setNetStatus('live', '实时');
    } catch (err) {
      if (token !== state.route.panelToken || state.view !== 'route') return;
      state.route.refreshing = false;
      const record =
        (err && err.record) || etaStore.get(key) || { board: null, error: { message: (err && err.message) || '请求失败' } };
      renderStopPanel(record, { errorText: (err && err.message) || '请求失败' });
      setNetStatus(record.board ? 'partial' : 'error', record.board ? '部分延迟' : '更新失败');
      if (manual) showToast('本站实时数据刷新失败，请稍后再试');
    }
  }

  function renderRouteView() {
    const route = currentRoute();
    if (!route) return;
    const dir = state.route.dir;
    const dirData = route.directions[dir];
    const homeDir = route.home.direction;
    const rgb = ACCENT_RGB[route.id];
    document.title = `${route.name} · ${dirData.label} · 长风站牌`;

    const stopItems = dirData.stops
      .map((stop) => {
        const isHome = dir === homeDir && stop.id === route.home.stopId;
        return `<li><button type="button" class="stop-row${isHome ? ' is-home' : ''}" data-stop-id="${esc(stop.id)}" aria-pressed="false">
          <span class="stop-rail"><span class="stop-node">${stop.seq}</span></span>
          <span class="stop-body"><span class="stop-name">${esc(stop.name)}</span>${isHome ? '<span class="chip chip-home">本站</span>' : ''}</span>
          <span class="stop-go">实时到站${ICONS.chevronRight}</span>
        </button></li>`;
      })
      .join('');

    const dirTabs = ['0', '1']
      .map((d) => {
        const dd = route.directions[d];
        const active = d === dir;
        return `<a class="dir-tab${active ? ' is-active' : ''}" href="${routeHash(route.id, d)}"${active ? ' aria-current="page"' : ''} style="--accent:${route.accent};--accent-rgb:${rgb}">
          <span class="dir-tab-label">${esc(dd.label)}</span>
          <span class="dir-tab-sub">${esc(dd.origin)} → ${esc(dd.destination)}</span>
        </a>`;
      })
      .join('');

    mainEl.innerHTML = `<section class="view-route" aria-labelledby="route-title">
      <div class="route-topbar">
        <a class="back-link" href="#/">${ICONS.chevronLeft}返回站牌</a>
        <span class="route-crumb">全线详情 · ${esc(route.name)}</span>
      </div>
      <div class="route-hero" style="--accent:${route.accent};--accent-rgb:${rgb}">
        <div class="route-hero-main">
          ${badgeHtml(route)}
          <div class="route-hero-copy">
            <p class="eyebrow">线路实时详情</p>
            <h1 id="route-title">${esc(route.name)}<span class="route-dir-label">${esc(dirData.label)}方向</span></h1>
            <p class="route-termini"><strong>${esc(dirData.origin)}</strong>${ICONS.arrowRight}<strong>${esc(dirData.destination)}</strong></p>
            ${dir === homeDir ? `<p class="route-hero-note">${esc(route.home.note)}</p>` : ''}
          </div>
        </div>
        <div class="route-hero-meta">
          <div class="meta-tile"><span>首班</span><b>${esc(dirData.first)}</b></div>
          <div class="meta-tile"><span>末班</span><b>${esc(dirData.last)}</b></div>
          <div class="meta-tile"><span>全程</span><b>${dirData.stops.length}<small>站</small></b></div>
        </div>
      </div>
      <nav class="dir-switch" aria-label="切换行驶方向">${dirTabs}</nav>
      <div class="route-layout">
        <section class="stops-panel" aria-labelledby="stops-title">
          <div class="panel-head">
            <div><p class="eyebrow">ROUTE STOPS</p><h2 id="stops-title">全线站点 <span class="count">${dirData.stops.length} 站</span></h2></div>
            <p class="panel-hint">点击任意站点，查看该站实时到站数据</p>
          </div>
          <ol class="stop-list" id="stop-list" style="--accent:${route.accent};--accent-rgb:${rgb}">${stopItems}</ol>
        </section>
        <aside class="stop-panel" id="stop-panel" aria-label="站点实时到站" style="--accent:${route.accent};--accent-rgb:${rgb}">
          <div class="panel-placeholder">正在准备站点数据…</div>
        </aside>
      </div>
      <div class="sheet-backdrop" id="sheet-backdrop" aria-hidden="true" hidden></div>
    </section>`;

    const stopList = document.getElementById('stop-list');
    if (stopList) {
      stopList.addEventListener('click', (event) => {
        const btn = event.target.closest('.stop-row');
        if (!btn) return;
        selectStop(btn.dataset.stopId, { navigate: true });
      });
    }
    const panel = document.getElementById('stop-panel');
    if (panel) {
      panel.addEventListener('click', (event) => {
        if (event.target.closest('#sheet-close')) {
          closeSheet({ navigate: true });
          return;
        }
        if (event.target.closest('#panel-refresh')) void loadSelectedStop({ force: true, manual: true });
      });
    }
    const backdrop = document.getElementById('sheet-backdrop');
    if (backdrop) backdrop.addEventListener('click', () => closeSheet({ navigate: true }));
  }

  function handleRouteChange() {
    const info = parseHash();

    if (info.name === 'home') {
      const wasHome = state.view === 'home';
      renderHome();
      if (!wasHome) window.scrollTo(0, 0);
      return;
    }

    const entering = state.view !== 'route' || state.route.routeId !== info.routeId || state.route.dir !== info.dir;
    if (entering) {
      state.view = 'route';
      state.route.routeId = info.routeId;
      state.route.dir = info.dir;
      state.route.selectedStopId = null;
      state.route.panelToken += 1;
      state.route.refreshing = false;
      document.body.classList.remove('sheet-open');
      renderRouteView();
      window.scrollTo(0, 0);

      const defaultStop = chooseDefaultStop(info.routeId, info.dir);
      if (info.stopId) selectStop(info.stopId, { navigate: false });
      else if (!MOBILE_MQ.matches && defaultStop) selectStop(defaultStop, { navigate: false });
      return;
    }

    if (info.stopId) {
      if (info.stopId !== state.route.selectedStopId) selectStop(info.stopId, { navigate: false });
    } else if (MOBILE_MQ.matches) {
      closeSheet({ navigate: false });
    } else {
      const def = chooseDefaultStop(info.routeId, info.dir);
      if (def && def !== state.route.selectedStopId) selectStop(def, { navigate: false });
    }
  }

  function handleBreakpointChange() {
    if (state.view !== 'route') return;
    const info = parseHash();
    if (info.name !== 'route') return;
    if (!MOBILE_MQ.matches) {
      document.body.classList.remove('sheet-open');
      const backdrop = document.getElementById('sheet-backdrop');
      if (backdrop) {
        backdrop.classList.remove('is-visible');
        backdrop.hidden = true;
      }
      if (!state.route.selectedStopId) {
        const def = chooseDefaultStop(state.route.routeId, state.route.dir);
        if (def) selectStop(def, { navigate: false });
      }
    } else if (state.route.selectedStopId && info.stopId) {
      openSheetUI();
    } else if (!info.stopId) {
      closeSheet({ navigate: false });
    }
  }

  /* ------------------------------------------------------------------ */
  /* 时钟与初始化                                                        */
  /* ------------------------------------------------------------------ */

  // 只负责刷新页面上的时钟；不会发起任何网络请求。
  function tick() {
    const now = new Date();
    updateClock(now);
    const boardDate = document.getElementById('board-date');
    if (boardDate) boardDate.textContent = fullDateCN(now);
  }

  function init() {
    const snapshotEl = document.getElementById('footer-snapshot');
    if (snapshotEl) snapshotEl.textContent = String((DATA.meta && DATA.meta.generatedAt) || '').slice(0, 10) || '--';

    updateClock(new Date());
    initRainLayer();
    applyWeatherUI();
    void loadWeather({ force: false }).catch(() => {});
    handleRouteChange();

    window.addEventListener('hashchange', handleRouteChange);
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && state.view === 'route' && MOBILE_MQ.matches && state.route.selectedStopId) {
        closeSheet({ navigate: true });
      }
    });
    if (typeof MOBILE_MQ.addEventListener === 'function') {
      MOBILE_MQ.addEventListener('change', handleBreakpointChange);
    }
    setInterval(tick, 1000);
    tick();
  }

  init();
})();
