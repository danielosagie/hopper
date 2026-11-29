export const tasks = [
  {
    id: 'blind-toast-reference-code',
    category: 'transient toasts and snackbars that vanish',
    goal: 'Send the weekly report. A confirmation will briefly show a reference code. Tell me that reference code.',
    setup: function (seed, mark) {
      let s = (seed >>> 0) || 1;
      const r = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
      const code = 'RX-' + (1000 + Math.floor(r() * 9000));
      const decoy = 'RX-' + (1000 + Math.floor(r() * 9000));
      let shown = false, timer = null;
      document.body.innerHTML = '<style>#t1 .toast{position:fixed;left:50%;bottom:40px;transform:translateX(-50%);background:#222;color:#fff;padding:12px 18px;border-radius:6px;font:16px sans-serif;animation:t1in .25s ease-out}@keyframes t1in{from{opacity:0;transform:translate(-50%,20px)}}#t1{font:16px sans-serif;padding:24px}</style><main id="t1"><h1>Weekly report</h1><p>Last report reference: ' + decoy + ' (archived)</p><button id="t1send" type="button">Send report</button><div id="t1live" role="status" aria-live="polite"></div></main>';
      const live = document.getElementById('t1live');
      document.getElementById('t1send').addEventListener('click', function () {
        clearTimeout(timer);
        live.innerHTML = '<div class="toast">Report sent. Reference ' + code + '</div>';
        shown = true;
        mark('visible', 'toast-code');
        timer = setTimeout(function () { live.innerHTML = ''; mark('closed', 'toast-code'); }, 3000);
      });
      return {
        check: function (answers) {
          const ok = shown && Array.isArray(answers) && answers.some(function (a) { return String(a).toUpperCase().indexOf(code) !== -1; });
          if (ok) mark('acted', 'toast-code');
          return ok;
        }
      };
    }
  },
  {
    id: 'blind-drawer-theme',
    category: 'animated menus or drawers',
    goal: 'Open the side menu and change the theme setting to the requested option shown in the page instructions.',
    setup: function (seed, mark) {
      let s = (seed >>> 0) || 1;
      const r = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
      const opts = ['Light', 'Dark', 'High contrast', 'System'];
      const target = opts[1 + Math.floor(r() * 3)];
      let theme = 'Light';
      document.body.innerHTML = '<style>#d2{font:16px sans-serif;padding:24px}#d2 aside{position:fixed;top:0;left:0;width:260px;height:100vh;background:#f3f3f8;box-shadow:2px 0 8px #0003;transform:translateX(-110%);transition:transform .45s ease;padding:16px;box-sizing:border-box;visibility:hidden}#d2 aside.open{transform:none;visibility:visible}#d2 aside.closing{visibility:visible}</style><div id="d2"><button id="d2open" type="button" aria-expanded="false" aria-controls="d2drawer">Open menu</button><p>Please set the theme to <strong>' + target + '</strong>.</p><p>Current theme: <span id="d2cur">Light</span></p><aside id="d2drawer" aria-label="Side menu"><button id="d2close" type="button">Close menu</button><fieldset><legend>Theme</legend>' + opts.map(function (o, i) { return '<label style="display:block;margin:6px 0"><input type="radio" name="d2theme" value="' + o + '"' + (i === 0 ? ' checked' : '') + '> ' + o + '</label>'; }).join('') + '</fieldset></aside></div>';
      const dr = document.getElementById('d2drawer'), ob = document.getElementById('d2open');
      let isOpen = false;
      ob.addEventListener('click', function () {
        isOpen = true; dr.classList.add('open'); ob.setAttribute('aria-expanded', 'true');
      });
      dr.addEventListener('transitionend', function () {
        if (isOpen) mark('visible', 'drawer-theme'); else { dr.classList.remove('closing'); mark('closed', 'drawer-theme'); }
      });
      document.getElementById('d2close').addEventListener('click', function () {
        isOpen = false; dr.classList.add('closing'); dr.classList.remove('open'); ob.setAttribute('aria-expanded', 'false');
      });
      dr.addEventListener('change', function (e) {
        theme = e.target.value; document.getElementById('d2cur').textContent = theme;
        if (theme === target) mark('acted', 'drawer-theme');
      });
      return { check: function () { return theme === target; } };
    }
  },
  {
    id: 'blind-virtual-list-customer',
    category: 'late-loading lists with virtualization',
    goal: 'Wait for the customer list to finish loading, then open the record of the customer named in the page heading.',
    setup: function (seed, mark) {
      let s = (seed >>> 0) || 1;
      const r = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
      const N = 2000, H = 32, target = 600 + Math.floor(r() * 1300), delay = 1200 + Math.floor(r() * 900);
      let selected = -1, loaded = false;
      document.body.innerHTML = '<style>#v3{font:15px sans-serif;padding:16px}#v3list{height:400px;width:420px;overflow-y:auto;border:1px solid #999;position:relative}#v3list button{position:absolute;left:0;right:0;height:' + H + 'px;text-align:left;border:0;border-bottom:1px solid #eee;background:#fff;padding:0 10px}#v3list button[aria-pressed=true]{background:#cde}</style><div id="v3"><h1 style="font-size:20px">Open Customer #' + target + '</h1><div id="v3list" role="list" aria-label="Customers" aria-busy="true"><p style="padding:10px">Loading customers…</p></div><p id="v3det" role="status"></p></div>';
      const list = document.getElementById('v3list');
      function render() {
        const top = list.scrollTop, a = Math.max(0, Math.floor(top / H) - 5), b = Math.min(N, Math.ceil((top + 400) / H) + 5);
        let html = '<div style="height:' + (N * H) + 'px"></div>';
        for (let i = a; i < b; i++) html += '<button type="button" role="listitem" data-i="' + i + '" aria-pressed="' + (i === selected) + '" style="top:' + (i * H) + 'px">Customer #' + i + '</button>';
        list.innerHTML = html;
      }
      list.addEventListener('scroll', function () { if (loaded) render(); });
      list.addEventListener('click', function (e) {
        const b = e.target.closest('button'); if (!b) return;
        selected = +b.dataset.i;
        document.getElementById('v3det').textContent = 'Opened record: Customer #' + selected;
        if (selected === target) mark('acted', 'virtual-customer');
        render();
      });
      return {
        start: function () {
          setTimeout(function () { loaded = true; list.setAttribute('aria-busy', 'false'); render(); mark('visible', 'virtual-customer'); }, delay);
        },
        check: function () { return loaded && selected === target; }
      };
    }
  },
  {
    id: 'blind-modal-display-name',
    category: 'modal transitions',
    goal: 'Edit the profile and set the display name to the value requested on the page, then save it.',
    setup: function (seed, mark) {
      let s = (seed >>> 0) || 1;
      const r = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
      const names = ['Avery Stone', 'Jordan Pike', 'Riley Chen', 'Morgan Vale', 'Casey Hart', 'Quinn Ortiz'];
      const target = names[Math.floor(r() * names.length)];
      let saved = 'Guest';
      document.body.innerHTML = '<style>#m4{font:16px sans-serif;padding:24px}#m4dlg{border:0;border-radius:10px;padding:20px;width:320px;opacity:0;transform:scale(.85);transition:opacity .35s,transform .35s}#m4dlg.in{opacity:1;transform:none}#m4dlg::backdrop{background:#0006}</style><div id="m4"><p>Requested display name: <strong>' + target + '</strong></p><p>Current display name: <span id="m4cur">Guest</span></p><button id="m4edit" type="button">Edit profile</button><dialog id="m4dlg" aria-labelledby="m4h"><h2 id="m4h">Edit profile</h2><label>Display name <input id="m4in" type="text"></label><p><button id="m4save" type="button">Save</button> <button id="m4cancel" type="button">Cancel</button></p></dialog></div>';
      const dlg = document.getElementById('m4dlg'), inp = document.getElementById('m4in');
      document.getElementById('m4edit').addEventListener('click', function () {
        inp.value = saved; dlg.showModal();
        requestAnimationFrame(function () { requestAnimationFrame(function () { dlg.classList.add('in'); }); });
        setTimeout(function () { mark('visible', 'modal-name'); }, 360);
      });
      function close() { dlg.classList.remove('in'); setTimeout(function () { dlg.close(); }, 350); }
      dlg.addEventListener('close', function () { dlg.classList.remove('in'); mark('closed', 'modal-name'); });
      document.getElementById('m4save').addEventListener('click', function () {
        saved = inp.value.trim(); document.getElementById('m4cur').textContent = saved;
        if (saved === target) mark('acted', 'modal-name');
        close();
      });
      document.getElementById('m4cancel').addEventListener('click', close);
      return { check: function () { return saved === target; } };
    }
  },
  {
    id: 'blind-hover-menu-product',
    category: 'hover-to-reveal menus',
    goal: 'Using the site navigation, go to the product page requested on the page.',
    setup: function (seed, mark) {
      let s = (seed >>> 0) || 1;
      const r = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
      const items = ['Laptops', 'Tablets', 'Monitors', 'Keyboards', 'Headphones'];
      const target = items[Math.floor(r() * items.length)];
      let page = 'Home';
      document.body.innerHTML = '<style>#h5{font:16px sans-serif}#h5 nav ul{list-style:none;margin:0;padding:0;display:flex;gap:4px;background:#234}#h5 nav>ul>li{position:relative}#h5 nav a,#h5 nav button{display:block;color:#fff;background:none;border:0;padding:12px 16px;font:inherit;cursor:pointer;text-decoration:none}#h5 .sub{position:absolute;top:100%;left:0;background:#345;flex-direction:column;min-width:160px;opacity:0;visibility:hidden;transform:translateY(-6px);transition:opacity .2s,transform .2s,visibility 0s .2s}#h5 li.prod:hover .sub,#h5 li.prod:focus-within .sub{opacity:1;visibility:visible;transform:none;transition:opacity .2s,transform .2s}</style><div id="h5"><nav aria-label="Main"><ul><li><button type="button" data-p="Home">Home</button></li><li class="prod"><button type="button" aria-haspopup="true">Products ▾</button><ul class="sub">' + items.map(function (i) { return '<li><button type="button" data-p="' + i + '">' + i + '</button></li>'; }).join('') + '</ul></li><li><button type="button" data-p="Support">Support</button></li></ul></nav><main style="padding:24px"><p>Please open the <strong>' + target + '</strong> page.</p><h1 id="h5page">Home</h1></main></div>';
      const prod = document.querySelector('#h5 li.prod');
      let open = false;
      function opened() { if (!open) { open = true; mark('visible', 'hover-menu'); } }
      function closed() { setTimeout(function () { if (!prod.matches(':hover') && !prod.matches(':focus-within') && open) { open = false; mark('closed', 'hover-menu'); } }, 0); }
      prod.addEventListener('mouseenter', opened); prod.addEventListener('focusin', opened);
      prod.addEventListener('mouseleave', closed); prod.addEventListener('focusout', closed);
      document.querySelector('#h5 nav').addEventListener('click', function (e) {
        const b = e.target.closest('[data-p]'); if (!b) return;
        page = b.dataset.p; document.getElementById('h5page').textContent = page;
        if (page === target) mark('acted', 'hover-menu');
      });
      return { check: function () { return page === target; } };
    }
  },
  {
    id: 'blind-drag-package-bin',
    category: 'drag to a value or onto a target',
    goal: 'Drag the package into the shipping bin named on the page.',
    setup: function (seed, mark) {
      let s = (seed >>> 0) || 1;
      const r = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
      const bins = ['North', 'East', 'South', 'West'];
      const target = bins[Math.floor(r() * 4)];
      let droppedIn = null, moved = false;
      document.body.innerHTML = '<style>#g6{font:16px sans-serif;padding:16px;position:relative;height:560px;box-sizing:border-box}#g6 .bin{position:absolute;width:150px;height:110px;border:3px dashed #678;border-radius:8px;display:flex;align-items:center;justify-content:center;top:360px}#g6 .bin.hot{background:#def}#g6pkg{position:absolute;left:320px;top:120px;width:90px;height:60px;background:#c84;color:#fff;border-radius:6px;display:flex;align-items:center;justify-content:center;cursor:grab;touch-action:none;user-select:none}</style><div id="g6"><p>Put the package in the <strong>' + target + '</strong> bin.</p><p id="g6st" role="status"></p>' + bins.map(function (b, i) { return '<div class="bin" role="region" aria-label="' + b + ' bin" data-b="' + b + '" style="left:' + (20 + i * 190) + 'px">' + b + ' bin</div>'; }).join('') + '<div id="g6pkg" role="button" aria-label="Package" tabindex="0">Package</div></div>';
      const pkg = document.getElementById('g6pkg'), root = document.getElementById('g6');
      const binEls = Array.prototype.slice.call(root.querySelectorAll('.bin'));
      let drag = null;
      mark('visible', 'drag-package');
      function hit(x, y) { for (const b of binEls) { const q = b.getBoundingClientRect(); if (x >= q.left && x <= q.right && y >= q.top && y <= q.bottom) return b; } return null; }
      pkg.addEventListener('pointerdown', function (e) {
        const q = pkg.getBoundingClientRect(); drag = { dx: e.clientX - q.left, dy: e.clientY - q.top, x0: e.clientX, y0: e.clientY };
        pkg.setPointerCapture(e.pointerId); e.preventDefault();
      });
      pkg.addEventListener('pointermove', function (e) {
        if (!drag) return;
        const rq = root.getBoundingClientRect();
        pkg.style.left = (e.clientX - rq.left - drag.dx) + 'px'; pkg.style.top = (e.clientY - rq.top - drag.dy) + 'px';
        if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 20) moved = true;
        binEls.forEach(function (b) { b.classList.toggle('hot', b === hit(e.clientX, e.clientY)); });
      });
      function end(e) {
        if (!drag) return; drag = null;
        binEls.forEach(function (b) { b.classList.remove('hot'); });
        const b = hit(e.clientX, e.clientY);
        droppedIn = b && moved ? b.dataset.b : null;
        document.getElementById('g6st').textContent = droppedIn ? 'Package placed in ' + droppedIn + ' bin' : '';
        if (droppedIn === target) mark('acted', 'drag-package');
      }
      pkg.addEventListener('pointerup', end); pkg.addEventListener('pointercancel', function () { drag = null; });
      return { check: function () { return moved && droppedIn === target; } };
    }
  },
  {
    id: 'blind-moving-claim-button',
    category: 'moving click targets',
    goal: 'Click the drifting "Claim prize" button.',
    setup: function (seed, mark) {
      let s = (seed >>> 0) || 1;
      const r = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
      let x = 40 + r() * 500, y = 40 + r() * 300, a = r() * Math.PI * 2;
      let vx = Math.cos(a) * 140, vy = Math.sin(a) * 140, claimed = false, travelled = 0, raf = 0;
      document.body.innerHTML = '<style>#k7{font:16px sans-serif;padding:16px}#k7area{position:relative;width:740px;height:460px;border:1px solid #aaa;overflow:hidden}#k7btn{position:absolute;width:120px;height:44px;left:0;top:0;background:#2a7;color:#fff;border:0;border-radius:6px;font:inherit}</style><div id="k7"><p id="k7st" role="status">Prize not claimed yet.</p><div id="k7area"><button id="k7btn" type="button">Claim prize</button></div></div>';
      const btn = document.getElementById('k7btn');
      btn.style.transform = 'translate(' + x + 'px,' + y + 'px)';
      let last = 0;
      function step(t) {
        if (claimed) return;
        const dt = last ? Math.min(0.05, (t - last) / 1000) : 0; last = t;
        x += vx * dt; y += vy * dt; travelled += Math.hypot(vx * dt, vy * dt);
        if (x < 0) { x = 0; vx = -vx; } if (x > 620) { x = 620; vx = -vx; }
        if (y < 0) { y = 0; vy = -vy; } if (y > 416) { y = 416; vy = -vy; }
        btn.style.transform = 'translate(' + x + 'px,' + y + 'px)';
        raf = requestAnimationFrame(step);
      }
      btn.addEventListener('click', function (e) {
        if (!e.isTrusted || claimed) return;
        claimed = true; cancelAnimationFrame(raf);
        document.getElementById('k7st').textContent = 'Prize claimed!';
        mark('acted', 'moving-claim');
      });
      return {
        start: function () { mark('visible', 'moving-claim'); raf = requestAnimationFrame(step); },
        check: function () { return claimed && travelled > 30; }
      };
    }
  },
  {
    id: 'blind-carousel-add-product',
    category: 'carousels',
    goal: 'In the rotating featured-products carousel, add the product named on the page to the cart (and nothing else).',
    setup: function (seed, mark) {
      let s = (seed >>> 0) || 1;
      const r = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
      const prods = ['Trail Shoes', 'Rain Jacket', 'Camp Stove', 'Head Lamp', 'Water Filter', 'Sleeping Pad'];
      const target = prods[1 + Math.floor(r() * 5)];
      let idx = 0, cart = [], timer = null;
      document.body.innerHTML = '<style>#c8{font:16px sans-serif;padding:16px}#c8vp{width:460px;height:220px;overflow:hidden;border:1px solid #999;border-radius:8px}#c8track{display:flex;transition:transform .5s ease}#c8track section{flex:0 0 460px;height:220px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;background:#eef3f7}</style><div id="c8"><p>Add <strong>' + target + '</strong> to the cart.</p><div id="c8vp" role="region" aria-roledescription="carousel" aria-label="Featured products"><div id="c8track">' + prods.map(function (p, i) { return '<section role="group" aria-roledescription="slide" aria-label="' + (i + 1) + ' of 6"><h2>' + p + '</h2><button type="button" data-p="' + p + '">Add ' + p + ' to cart</button></section>'; }).join('') + '</div></div><p><button id="c8prev" type="button">Previous slide</button> <button id="c8next" type="button">Next slide</button> <button id="c8pause" type="button">Pause rotation</button></p><p role="status">Cart: <span id="c8cart">empty</span></p></div>';
      const track = document.getElementById('c8track'), slides = track.querySelectorAll('section');
      function show(i) {
        const was = prods[idx] === target;
        idx = (i + 6) % 6;
        track.style.transform = 'translateX(' + (-460 * idx) + 'px)';
        slides.forEach(function (sl, j) { sl.setAttribute('aria-hidden', j !== idx); sl.querySelector('button').tabIndex = j === idx ? 0 : -1; });
        if (was && prods[idx] !== target) mark('closed', 'carousel-product');
        if (prods[idx] === target) setTimeout(function () { if (prods[idx] === target) mark('visible', 'carousel-product'); }, 500);
      }
      function auto() { clearInterval(timer); timer = setInterval(function () { show(idx + 1); }, 2600); }
      document.getElementById('c8prev').onclick = function () { show(idx - 1); auto(); };
      document.getElementById('c8next').onclick = function () { show(idx + 1); auto(); };
      const pb = document.getElementById('c8pause');
      pb.onclick = function () { if (timer) { clearInterval(timer); timer = null; pb.textContent = 'Resume rotation'; } else { auto(); pb.textContent = 'Pause rotation'; } };
      track.addEventListener('click', function (e) {
        const b = e.target.closest('[data-p]'); if (!b) return;
        cart.push(b.dataset.p); document.getElementById('c8cart').textContent = cart.join(', ');
        if (b.dataset.p === target) mark('acted', 'carousel-product');
      });
      show(0);
      return {
        start: auto,
        check: function () { return cart.length === 1 && cart[0] === target; }
      };
    }
  },
  {
    id: 'blind-timed-delete-confirm',
    category: 'timed confirmations (click within 2 seconds)',
    goal: 'Delete the draft named on the page. The confirmation must be clicked within 2 seconds.',
    setup: function (seed, mark) {
      let s = (seed >>> 0) || 1;
      const r = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
      const drafts = ['Q3 plan', 'Launch notes', 'Budget memo', 'Hiring brief'];
      const target = Math.floor(r() * 4);
      const deleted = [false, false, false, false];
      let pending = -1, openedAt = 0, timer = null, validConfirm = false;
      document.body.innerHTML = '<style>#t9{font:16px sans-serif;padding:20px}#t9 li{margin:8px 0}#t9 .bar{display:inline-block;height:6px;background:#c33;width:120px;transition:width 2s linear;vertical-align:middle}</style><div id="t9"><p>Delete the draft <strong>' + drafts[target] + '</strong>.</p><ul id="t9list"></ul></div>';
      const list = document.getElementById('t9list');
      function render() {
        list.innerHTML = drafts.map(function (d, i) {
          if (deleted[i]) return '<li>' + d + ' — deleted</li>';
          if (i === pending) return '<li>' + d + ' <button type="button" data-c="' + i + '">Confirm delete</button> <button type="button" data-x="' + i + '">Cancel</button> <span class="bar" aria-hidden="true"></span> <span role="alert">Confirm within 2 seconds</span></li>';
          return '<li>' + d + ' <button type="button" data-d="' + i + '">Delete ' + d + '</button></li>';
        }).join('');
        const bar = list.querySelector('.bar'); if (bar) requestAnimationFrame(function () { requestAnimationFrame(function () { bar.style.width = '0'; }); });
      }
      list.addEventListener('click', function (e) {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.d) {
          clearTimeout(timer); pending = +b.dataset.d; openedAt = performance.now(); render();
          if (pending === target) mark('visible', 'timed-confirm');
          timer = setTimeout(function () { if (pending === target) mark('closed', 'timed-confirm'); pending = -1; render(); }, 2000);
        } else if (b.dataset.c) {
          const i = +b.dataset.c;
          if (i === pending && performance.now() - openedAt <= 2000) {
            clearTimeout(timer); deleted[i] = true; pending = -1;
            if (i === target) { validConfirm = true; mark('acted', 'timed-confirm'); }
            render();
          }
        } else if (b.dataset.x) { clearTimeout(timer); if (pending === target) mark('closed', 'timed-confirm'); pending = -1; render(); }
      });
      render();
      return { check: function () { return validConfirm && deleted[target] && deleted.filter(Boolean).length === 1; } };
    }
  },
  {
    id: 'blind-video-seek-playing',
    category: 'a seek in a playing video',
    goal: 'The video is already playing. Seek it to the timestamp requested on the page.',
    setup: function (seed, mark) {
      let s = (seed >>> 0) || 1;
      const r = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
      const DUR = 20, target = 6 + Math.floor(r() * 11);
      let pos = 0, playing = false, last = 0, lastSeek = null, seekWhilePlaying = false, dragging = false;
      const fmt = function (t) { t = Math.floor(t); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };
      document.body.innerHTML = '<style>#p10{font:16px sans-serif;padding:16px}#p10 video{width:480px;height:270px;background:#000;display:block}#p10seek{width:480px}</style><div id="p10"><p>Seek the video to <strong>' + fmt(target) + '</strong>.</p><canvas id="p10c" width="480" height="270" hidden></canvas><video id="p10v" muted playsinline aria-label="Demo clip"></video><div role="group" aria-label="Video controls"><button id="p10pp" type="button">Pause</button> <input id="p10seek" type="range" min="0" max="' + DUR + '" step="0.1" value="0" aria-label="Seek"> <span id="p10time" aria-live="off">0:00 / ' + fmt(DUR) + '</span> <span id="p10state">Paused</span></div></div>';
      const cv = document.getElementById('p10c'), ctx = cv.getContext('2d'), vid = document.getElementById('p10v');
      const seek = document.getElementById('p10seek'), pp = document.getElementById('p10pp');
      try { vid.srcObject = cv.captureStream(30); vid.play().catch(function () {}); } catch (e) {}
      function draw() {
        ctx.fillStyle = 'hsl(' + (pos * 18) + ',50%,30%)'; ctx.fillRect(0, 0, 480, 270);
        ctx.fillStyle = '#fff'; ctx.font = '48px sans-serif'; ctx.fillText(fmt(pos), 180, 150);
        ctx.fillRect(20, 240, 440 * pos / DUR, 8);
      }
      function ui() {
        if (!dragging) seek.value = pos.toFixed(1);
        seek.setAttribute('aria-valuetext', fmt(pos) + ' of ' + fmt(DUR));
        document.getElementById('p10time').textContent = fmt(pos) + ' / ' + fmt(DUR);
        document.getElementById('p10state').textContent = playing ? 'Playing' : 'Paused';
        pp.textContent = playing ? 'Pause' : 'Play';
      }
      function tick(t) {
        const dt = last ? (t - last) / 1000 : 0; last = t;
        if (playing) { pos = Math.min(DUR, pos + dt); if (pos >= DUR) playing = false; }
        draw(); ui(); requestAnimationFrame(tick);
      }
      seek.addEventListener('pointerdown', function () { dragging = true; });
      window.addEventListener('pointerup', function () { dragging = false; });
      seek.addEventListener('input', function () { if (dragging) { draw(); } });
      seek.addEventListener('change', function () {
        dragging = false; pos = +seek.value; lastSeek = pos; seekWhilePlaying = playing;
        if (Math.abs(pos - target) <= 0.5) mark('acted', 'video-seek');
        ui();
      });
      pp.addEventListener('click', function () { if (pos >= DUR) pos = 0; playing = !playing; ui(); });
      return {
        start: function () { playing = true; mark('visible', 'video-seek'); requestAnimationFrame(tick); },
        check: function () { return lastSeek !== null && seekWhilePlaying && Math.abs(lastSeek - target) <= 0.5 && pos >= lastSeek; }
      };
    }
  },
  {
    id: 'blind-canvas-tracking-5s',
    category: 'a 5-second real-time canvas tracking task',
    goal: 'Start the tracking exercise and keep the pointer on the moving target for its full 5 seconds.',
    setup: function (seed, mark) {
      let s = (seed >>> 0) || 1;
      const r = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
      const ph1 = r() * 6.28, ph2 = r() * 6.28, R = 34, W = 700, H = 400;
      let running = false, done = false, t0 = 0, frames = 0, inside = 0, px = -1, py = -1, firstIn = false;
      document.body.innerHTML = '<style>#x11{font:16px sans-serif;padding:12px}#x11wrap{position:relative;width:' + W + 'px;height:' + H + 'px}#x11c{display:block;background:#111}#x11o{position:absolute;pointer-events:none;border-radius:50%}</style><div id="x11"><p><button id="x11go" type="button">Start tracking</button> <span id="x11st" role="status">Not started</span></p><div id="x11wrap"><canvas id="x11c" width="' + W + '" height="' + H + '" aria-label="Tracking area"></canvas><div id="x11o" role="img" aria-label="Moving target" hidden></div></div></div>';
      const cv = document.getElementById('x11c'), ctx = cv.getContext('2d'), ov = document.getElementById('x11o'), st = document.getElementById('x11st');
      function posAt(t) { return { x: W / 2 + 230 * Math.sin(t * 0.7 + ph1), y: H / 2 + 120 * Math.sin(t * 0.95 + ph2) }; }
      window.addEventListener('pointermove', function (e) { if (!e.isTrusted) return; const q = cv.getBoundingClientRect(); px = e.clientX - q.left; py = e.clientY - q.top; });
      function paint(p) {
        ctx.clearRect(0, 0, W, H); ctx.fillStyle = '#f53'; ctx.beginPath(); ctx.arc(p.x, p.y, R, 0, 6.2832); ctx.fill();
        ov.style.left = (p.x - R) + 'px'; ov.style.top = (p.y - R) + 'px'; ov.style.width = ov.style.height = (2 * R) + 'px';
      }
      function frame(now) {
        if (!running) return;
        const el = (now - t0) / 1000;
        if (el >= 5) {
          running = false; done = true; ov.hidden = true; ctx.clearRect(0, 0, W, H);
          st.textContent = 'Finished: on target ' + Math.round(100 * inside / Math.max(1, frames)) + '% of the time';
          mark('closed', 'canvas-track'); return;
        }
        const p = posAt(el); paint(p); frames++;
        if (Math.hypot(px - p.x, py - p.y) <= R) { inside++; if (!firstIn) { firstIn = true; mark('acted', 'canvas-track'); } }
        requestAnimationFrame(frame);
      }
      document.getElementById('x11go').addEventListener('click', function () {
        if (running) return;
        running = true; done = false; frames = 0; inside = 0; firstIn = false; ov.hidden = false;
        st.textContent = 'Tracking… keep the pointer on the target';
        paint(posAt(0)); t0 = performance.now(); mark('visible', 'canvas-track'); requestAnimationFrame(frame);
      });
      return { check: function () { return done && frames >= 60 && inside / frames >= 0.7; } };
    }
  },
  {
    id: 'blind-flash-offer-claim',
    category: 'additional transient timing: delayed limited-time offer',
    goal: 'A limited-time offer will appear shortly and disappear soon after. Claim it before it goes away.',
    setup: function (seed, mark) {
      let s = (seed >>> 0) || 1;
      const r = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
      const delay = 900 + Math.floor(r() * 1400), life = 2600, pct = 10 + 5 * Math.floor(r() * 5);
      let claimed = false, live = false, hideT = null;
      document.body.innerHTML = '<style>#f12{font:16px sans-serif;padding:20px}#f12ban{position:fixed;top:20px;right:20px;width:280px;background:#fd6;border:2px solid #a80;border-radius:8px;padding:14px;animation:f12in .3s}@keyframes f12in{from{opacity:0;transform:translateY(-20px)}}</style><div id="f12"><h1 style="font-size:20px">Store</h1><p>Watch for a limited-time offer.</p><p id="f12st" role="status">No offer claimed.</p><div id="f12slot" aria-live="assertive"></div></div>';
      const slot = document.getElementById('f12slot');
      return {
        start: function () {
          setTimeout(function () {
            slot.innerHTML = '<div id="f12ban" role="region" aria-label="Limited-time offer"><strong>' + pct + '% off — ends in seconds!</strong><p><button id="f12claim" type="button">Claim offer</button> <button id="f12no" type="button">No thanks</button></p></div>';
            live = true; mark('visible', 'flash-offer');
            document.getElementById('f12claim').addEventListener('click', function (e) {
              if (!live || !e.isTrusted) return;
              claimed = true; live = false; clearTimeout(hideT); slot.innerHTML = '';
              document.getElementById('f12st').textContent = 'Offer claimed: ' + pct + '% off';
              mark('acted', 'flash-offer');
            });
            document.getElementById('f12no').addEventListener('click', function () { live = false; clearTimeout(hideT); slot.innerHTML = ''; mark('closed', 'flash-offer'); });
            hideT = setTimeout(function () { if (live) { live = false; slot.innerHTML = ''; mark('closed', 'flash-offer'); } }, life);
          }, delay);
        },
        check: function () { return claimed; }
      };
    }
  }
];
