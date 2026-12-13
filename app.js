/* 抽奖悬赏聚合站 · 纯前端渲染
 * 数据来自同目录 data.json（静态快照，由 scripts/sync.py 每日更新）。
 * 时间均为北京时间；倒计时每 60 秒刷新一次。 */
(function () {
  'use strict';

  var TZ = 'Asia/Shanghai';
  var state = { category: 'all', freeOnly: false, sort: 'deadline', query: '' };
  var data = null; // { generated_at_display, listings: [...] }
  var timer = null;

  var $ = function (id) { return document.getElementById(id); };
  var listEl = $('list'), statusEl = $('statusline'), urgentEl = $('urgent');

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ---- 时间（北京时间） ----
  function nowBeijing() { return new Date(new Date().toLocaleString('en-US', { timeZone: TZ })); }
  function isDateOnly(s) { return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s); }
  function parseEnds(s) {
    if (!s) return null;
    if (isDateOnly(s)) return new Date(s + 'T23:59:59+08:00'); // 日期-only：按当天结束算
    return new Date(s);
  }
  function beijingParts(d) {
    var p = new Intl.DateTimeFormat('zh-CN', {
      timeZone: TZ, year: 'numeric', month: 'numeric', day: 'numeric',
      hour: '2-digit', minute: '2-digit', hour12: false
    }).formatToParts(d);
    var o = {};
    p.forEach(function (x) { o[x.type] = x.value; });
    return o;
  }
  function fmtDeadline(d) {
    var p = beijingParts(d);
    return p.month + '月' + p.day + '日 ' + p.hour + ':' + p.minute + ' 截止';
  }
  function fmtMoney(n) {
    if (n == null) return '';
    var v = Math.round(n * 100) / 100;
    var s = Number.isInteger(v) ? String(v) : v.toFixed(2);
    return '$' + s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function countdownText(item, now) {
    var s = item.ends_at;
    if (!s) return { text: '', soon: false };
    if (isDateOnly(s)) {
      var today = nowBeijing();
      today.setHours(0, 0, 0, 0);
      var target = new Date(s + 'T00:00:00+08:00');
      var days = Math.round((target - today) / 86400000);
      if (days <= 0) return { text: '今天开奖', soon: true };
      if (days === 1) return { text: '剩 1 天', soon: true };
      return { text: '剩 ' + days + ' 天', soon: false };
    }
    var end = new Date(s);
    var ms = end - now;
    if (ms <= 0) return { text: '', soon: false };
    var min = Math.floor(ms / 60000);
    var h = Math.floor(min / 60), m = min % 60, d = Math.floor(h / 24);
    if (d >= 1) return { text: '剩 ' + d + ' 天 ' + (h % 24) + ' 小时', soon: false };
    if (h >= 1) return { text: '剩 ' + h + ' 小时 ' + m + ' 分', soon: true };
    return { text: '剩 ' + m + ' 分钟', soon: true };
  }
  function isExpired(item, now) {
    var end = parseEnds(item.ends_at);
    if (!end) return false;
    if (isDateOnly(item.ends_at)) {
      var today = nowBeijing();
      today.setHours(0, 0, 0, 0);
      return new Date(item.ends_at + 'T00:00:00+08:00') < today;
    }
    return end <= now;
  }

  // ---- 过滤与排序 ----
  function isFree(item) {
    return item.kind === 'lottery' || item.entry_fee_usd == null || item.entry_fee_usd === 0;
  }
  function visibleListings(now) {
    return (data.listings || []).filter(function (it) { return !isExpired(it, now); });
  }
  function applyFilters(now) {
    var q = state.query.trim().toLowerCase();
    return visibleListings(now).filter(function (it) {
      if (state.freeOnly && !isFree(it)) return false;
      if (q) {
        var hay = [it.title, it.host, it.conditions, it.category].join(' ').toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      if (state.category === 'lottery' && it.kind !== 'lottery') return false;
      if (state.category === 'bounty' && it.kind !== 'bounty') return false;
      return true;
    }).sort(function (a, b) {
      var ea = parseEnds(a.ends_at), eb = parseEnds(b.ends_at);
      if (state.sort === 'prize') {
        var pa = a.reward_usd == null ? -1 : a.reward_usd;
        var pb = b.reward_usd == null ? -1 : b.reward_usd;
        if (pb !== pa) return pb - pa;
      }
      var ta = ea ? ea.getTime() : Infinity, tb = eb ? eb.getTime() : Infinity;
      return ta - tb;
    });
  }
  function categoryCounts(now) {
    var base = visibleListings(now).filter(function (it) {
      if (state.freeOnly && !isFree(it)) return false;
      var q = state.query.trim().toLowerCase();
      if (q) {
        var hay = [it.title, it.host, it.conditions, it.category].join(' ').toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
    return {
      all: base.length,
      lottery: base.filter(function (i) { return i.kind === 'lottery'; }).length,
      bounty: base.filter(function (i) { return i.kind === 'bounty'; }).length
    };
  }

  // ---- 渲染 ----
  function render() {
    if (!data) return;
    var now = new Date();
    var all = visibleListings(now);
    var freeCount = all.filter(isFree).length;
    var pool = all.reduce(function (s, it) { return s + (it.reward_usd || 0); }, 0);
    $('stat-total').textContent = all.length;
    $('stat-free').textContent = freeCount;
    $('stat-pool').textContent = fmtMoney(Math.round(pool * 100) / 100);

    // 最紧迫
    var timed = all.filter(function (it) { return it.ends_at; })
      .sort(function (a, b) { return parseEnds(a.ends_at) - parseEnds(b.ends_at); });
    if (timed.length) {
      var top = timed[0];
      var cd = countdownText(top, now);
      urgentEl.innerHTML = '最紧迫 <a href="' + esc(top.url) + '" target="_blank" rel="noopener">' +
        esc(top.title) + '</a> <span class="cd' + (cd.soon ? ' soon' : '') + '">' + esc(cd.text) + '</span>';
    } else {
      urgentEl.textContent = '';
    }

    // 分类计数
    var counts = categoryCounts(now);
    $('count-all').textContent = counts.all;
    $('count-lottery').textContent = counts.lottery;
    $('count-bounty').textContent = counts.bounty;

    // 列表
    var rows = applyFilters(now);
    if (!all.length) {
      listEl.innerHTML = '<p class="empty">现在没有在开的场次，点「刷新」再拉一次。</p>';
      return;
    }
    if (!rows.length) {
      listEl.innerHTML = '<p class="empty">这个筛选下没有场次，换个条件看看。</p>';
      return;
    }
    var html = '';
    rows.forEach(function (it, idx) {
      var cd2 = countdownText(it, now);
      var label = it.time_label || (it.ends_at ? fmtDeadline(new Date(it.ends_at)) : '');
      var feeBadge = it.kind === 'lottery'
        ? '<span class="badge free">免费</span>'
        : (it.entry_fee_usd == null || it.entry_fee_usd === 0
          ? '<span class="badge free">免费</span>'
          : '<span class="badge fee">报名费 ' + fmtMoney(it.entry_fee_usd) + '</span>');
      html += '<article>' +
        '<div class="item-main">' +
          '<span class="kind ' + it.kind + '">' + (it.kind === 'lottery' ? 'B站免费抽奖' : 'make.fun 悬赏') + '</span>' +
          '<span class="host">' + esc(it.host) + '</span>' + feeBadge +
          '<h3><a href="' + esc(it.url) + '" target="_blank" rel="noopener">' + esc(it.title) + '</a></h3>' +
          (it.conditions ? '<p class="cond">' + esc(it.conditions) + '</p>' : '') +
          (it.note ? '<p class="note">' + esc(it.note) + '</p>' : '') +
          (it.kind === 'bounty' && it.paid_places != null
            ? '<p class="meta">前 ' + it.paid_places + ' 名分奖金' +
              (it.submissions != null ? ' · 已交 ' + Number(it.submissions).toLocaleString('en-US') + ' 份' : '') + '</p>'
            : '') +
        '</div>' +
        '<div class="item-side">' +
          (it.reward_usd != null ? '<span class="prize">' + fmtMoney(it.reward_usd) + '</span>' : '') +
          (label ? '<span class="deadline">' + esc(label) + '</span>' : '') +
          (cd2.text ? '<span class="countdown' + (cd2.soon ? ' soon' : '') + '">' + esc(cd2.text) + '</span>' : '') +
          '<a class="go" href="' + esc(it.url) + '" target="_blank" rel="noopener">去原页 →</a>' +
        '</div>' +
      '</article>';
      if (idx === 4 && rows.length > 6) {
        html += '<div class="ad infeed" role="complementary" aria-label="广告位">' +
          '<span class="ad-tag">广告</span>' +
          '<span class="ad-text">信息流广告 · 预留广告位，AdSense 审核通过后接入</span></div>';
      }
    });
    listEl.innerHTML = html;
  }

  function setStatus(msg, isError) {
    statusEl.textContent = msg;
    statusEl.className = 'statusline' + (isError ? ' error' : '');
  }

  function loadData(bust) {
    var url = 'data.json' + (bust ? '?t=' + Date.now() : '');
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (json) {
      data = json;
      setStatus('数据更新于 ' + (json.generated_at_display || json.generated_at || '未知时间'));
      render();
    }).catch(function () {
      if (data) {
        setStatus('这次同步没成功，下面是上次存下的数据', true);
      } else {
        statusEl.innerHTML = '数据没拉下来。 <button type="button" id="retry">再试一次</button>';
        $('retry').addEventListener('click', function () { loadData(true); });
        listEl.innerHTML = '';
      }
    });
  }

  // ---- 页眉日期 ----
  (function dateline() {
    var p = beijingParts(new Date());
    var week = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'][new Date().getDay()];
    // 注意：getDay 取的是本地星期，与北京时间的星期在跨日临界点可能差一天；用北京时间的年月日重算
    var d = new Date(p.year + '-' + p.month + '-' + p.day + 'T12:00:00+08:00');
    week = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'][d.getDay()];
    $('dateline').textContent = p.year + '年' + p.month + '月' + p.day + '日' + week +
      ' · B站免费抽奖逐条核对原动态 · make.fun 悬赏公开接口同步';
  })();

  // ---- 控件 ----
  document.querySelectorAll('#cats button').forEach(function (btn) {
    btn.addEventListener('click', function () {
      state.category = btn.getAttribute('data-cat');
      document.querySelectorAll('#cats button').forEach(function (b) {
        b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
      });
      render();
    });
  });
  $('free-only').addEventListener('click', function () {
    state.freeOnly = !state.freeOnly;
    this.setAttribute('aria-pressed', state.freeOnly ? 'true' : 'false');
    render();
  });
  $('sort-toggle').addEventListener('click', function () {
    state.sort = state.sort === 'deadline' ? 'prize' : 'deadline';
    this.textContent = state.sort === 'deadline' ? '快截止优先 ⇅' : '奖金高优先 ⇅';
    render();
  });
  $('search').addEventListener('input', function () {
    state.query = this.value;
    render();
  });
  $('refresh').addEventListener('click', function () {
    var btn = this;
    btn.textContent = '同步中…';
    btn.disabled = true;
    loadData(true).finally(function () {
      btn.textContent = '刷新';
      btn.disabled = false;
    });
  });

  loadData(false);
  timer = setInterval(render, 60000);
})();
