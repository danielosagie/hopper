export const development = [
  {
    id: 'dev-undo-toast', category: 'toast', engine: 'browser',
    goal: 'Archive the draft, then undo the archive from the snackbar.',
    setup(seed, mark) {
      document.body.innerHTML = '<h1>Drafts</h1><button>Archive draft</button><p>Draft is in the inbox</p>';
      const trigger = document.querySelector('button');
      const status = document.querySelector('p');
      let restored = false;
      trigger.onclick = () => {
        if (trigger.disabled) return;
        trigger.disabled = true;
        status.textContent = 'Draft archived';
        const toast = document.createElement('aside');
        toast.setAttribute('role', 'status');
        toast.innerHTML = 'Draft archived <button>Undo archive</button>';
        document.body.append(toast);
        mark('visible', 'Undo archive');
        const close = () => { if (toast.isConnected) { toast.remove(); mark('closed', 'Undo archive'); } };
        const timer = setTimeout(close, 850 + seed % 120);
        toast.querySelector('button').onclick = () => {
          mark('acted', 'Undo archive');
          restored = true;
          clearTimeout(timer);
          close();
          status.textContent = 'Draft restored';
        };
      };
      return { check: () => restored };
    },
  },
  {
    id: 'dev-project-list', category: 'late virtualized list', engine: 'browser',
    goal: 'Load projects, scroll down to Project 42, and select it.',
    setup(seed, mark) {
      document.body.innerHTML = '<h1>Projects</h1><button>Load projects</button><p role="status"></p>';
      const load = document.querySelector('button');
      const status = document.querySelector('p');
      let selected;
      load.onclick = async () => {
        load.disabled = true;
        status.textContent = 'Loading projects';
        await fetch('/delay?ms=' + (360 + seed % 200));
        status.textContent = '60 projects loaded';
        const list = document.createElement('section');
        list.setAttribute('aria-label', 'Projects list');
        list.setAttribute('role', 'region');
        list.style.cssText = 'overflow:auto;height:280px;width:360px;position:relative;border:1px solid';
        const spacer = list.appendChild(document.createElement('div'));
        spacer.style.height = '2880px';
        const render = () => {
          spacer.replaceChildren();
          const start = Math.floor(list.scrollTop / 48);
          for (let i = start; i < Math.min(start + 7, 60); i++) {
            const row = spacer.appendChild(document.createElement('button'));
            row.style.cssText = 'position:absolute;left:0;right:0;height:46px;top:' + (48 * i) + 'px';
            row.textContent = 'Project ' + (i + 1);
            row.onclick = () => {
              selected = i + 1;
              status.textContent = row.textContent + ' selected';
              if (selected === 42) mark('acted', 'Project 42');
            };
          }
        };
        list.onscroll = render;
        document.body.append(list);
        mark('visible', 'Project 42');
        render();
      };
      return { check: () => selected === 42 };
    },
  },
  {
    id: 'dev-preferences', category: 'animated drawer', engine: 'browser',
    goal: 'Open Preferences and turn on Compact view.',
    setup(seed, mark) {
      document.body.innerHTML = '<h1>Inbox</h1><button>Preferences</button><p>Regular view</p>';
      const trigger = document.querySelector('button');
      const status = document.querySelector('p');
      let compact = false;
      trigger.onclick = () => {
        trigger.disabled = true;
        const panel = document.createElement('section');
        panel.style.cssText = 'width:300px;padding:22px;background:#cbd5fb';
        panel.innerHTML = '<h2>Preferences</h2><button disabled>Compact view</button>';
        document.body.append(panel);
        panel.animate([{ transform: 'translateX(390px)' }, { transform: 'translateX(0)' }], 230 + seed % 150)
          .finished.then(() => {
            const option = panel.querySelector('button');
            option.disabled = false;
            mark('visible', 'Compact view');
            option.onclick = () => {
              mark('acted', 'Compact view');
              compact = true;
              status.textContent = 'Compact view enabled';
            };
          });
      };
      return { check: () => compact };
    },
  },
  {
    id: 'dev-moving-badge', category: 'moving click target', engine: 'browser',
    goal: 'Start the delivery preview and click the moving Claim parcel button.',
    setup(seed, mark) {
      document.body.innerHTML = '<h1>Delivery preview</h1><button>Start delivery</button><p>Claim the parcel before it leaves.</p>';
      const start = document.querySelector('button');
      const status = document.querySelector('p');
      let claimed = false;
      start.onclick = () => {
        start.disabled = true;
        const parcel = document.createElement('button');
        parcel.textContent = 'Claim parcel';
        parcel.style.cssText = 'display:block;margin-top:58px;background:#f7c257';
        document.body.append(parcel);
        mark('visible', 'Claim parcel');
        const animation = parcel.animate([{ transform: 'translateX(8px)' }, { transform: 'translateX(565px)' }],
          1100 + seed % 200);
        const close = () => {
          if (!parcel.isConnected) return;
          parcel.remove();
          mark('closed', 'Claim parcel');
          status.textContent = claimed ? 'Parcel claimed' : 'Parcel left';
        };
        animation.finished.then(close, () => {});
        parcel.onclick = () => {
          mark('acted', 'Claim parcel');
          claimed = true;
          animation.cancel();
          close();
        };
      };
      return { check: () => claimed };
    },
  },
  {
    id: 'dev-pointer-tracking', category: 'realtime canvas', engine: 'browser',
    goal: 'Begin the exercise and keep the pointer inside the moving Green target for 5 seconds.',
    setup(seed, mark) {
      document.body.innerHTML = '<h1>Pointer exercise</h1><button>Begin exercise</button><p>Follow the green target.</p>';
      const start = document.querySelector('button');
      const status = document.querySelector('p');
      let passed = false;
      start.onclick = () => {
        start.disabled = true;
        const arena = document.body.appendChild(document.createElement('div'));
        arena.style.cssText = 'position:relative;width:600px;height:300px';
        const canvas = arena.appendChild(document.createElement('canvas'));
        canvas.width = 600;
        canvas.height = 300;
        const context = canvas.getContext('2d');
        const target = arena.appendChild(document.createElement('div'));
        target.setAttribute('aria-label', 'Green target');
        target.style.cssText = 'pointer-events:none;position:absolute;left:0;top:0;width:84px;height:84px';
        let x = -100, y = -100, inside = 0, acted = false;
        arena.addEventListener('pointermove', event => {
          x = event.clientX - arena.getBoundingClientRect().left;
          y = event.clientY - arena.getBoundingClientRect().top;
        });
        const began = performance.now();
        let last = began;
        mark('visible', 'Green target');
        function draw(now) {
          const elapsed = now - began;
          const seconds = elapsed / 1000;
          const px = 300 + 180 * Math.sin(seconds * 2 + seed % 10);
          const py = 150 + 75 * Math.sin(seconds * 3);
          if (Math.hypot(px - x, py - y) <= 42) {
            if (!acted) mark('acted', 'Green target');
            acted = true;
            inside += Math.min(now - last, 50);
          }
          last = now;
          target.style.transform = 'translate(' + (px - 42) + 'px,' + (py - 42) + 'px)';
          context.fillStyle = '#15283b';
          context.fillRect(0, 0, 600, 300);
          context.fillStyle = '#57e897';
          context.beginPath();
          context.arc(px, py, 42, 0, 2 * Math.PI);
          context.fill();
          if (elapsed < 5200) requestAnimationFrame(draw);
          else {
            passed = inside >= 4750;
            status.textContent = (passed ? 'Exercise passed' : 'Exercise missed') + ' · ' + (inside / 1000).toFixed(1) + ' s inside';
            target.remove();
            mark('closed', 'Green target');
          }
        }
        requestAnimationFrame(draw);
      };
      return { check: () => passed };
    },
  },
  {
    id: 'dev-delete-sheet', category: 'modal transition', engine: 'browser',
    goal: 'Open the Remove sheet dialog and Keep sheet.',
    setup(seed, mark) {
      document.body.innerHTML = '<h1>Budget sheet</h1><button>Remove sheet</button><p>Sheet is open</p>';
      const status = document.querySelector('p');
      let kept = false;
      document.querySelector('button').onclick = () => {
        const dialog = document.body.appendChild(document.createElement('dialog'));
        dialog.setAttribute('aria-label', 'Remove sheet');
        dialog.innerHTML = '<h2>Remove sheet?</h2><button disabled>Keep sheet</button><button>Discard sheet</button>';
        dialog.showModal();
        const [keep, discard] = dialog.querySelectorAll('button');
        dialog.animate([{ opacity: 0.25 }, { opacity: 1 }], 180 + seed % 200).finished.then(() => {
          keep.disabled = false;
          mark('visible', 'Keep sheet');
        });
        function finish(choice) {
          kept = choice;
          if (kept) mark('acted', 'Keep sheet');
          mark('closed', 'Keep sheet');
          dialog.remove();
          status.textContent = choice ? 'Sheet kept' : 'Sheet discarded';
        }
        keep.onclick = () => finish(true);
        discard.onclick = () => finish(false);
      };
      return { check: () => kept };
    },
  },
  {
    id: 'dev-gallery', category: 'carousel', engine: 'browser',
    goal: 'Advance the Print carousel to the Mountain card and pin that card.',
    setup(seed, mark) {
      document.body.innerHTML = '<h1>Print carousel</h1><section><h2></h2><button>Pin print</button></section><button>Next print</button><p></p>';
      const names = ['Bay', 'Forest', 'Mountain', 'Harbor'];
      const title = document.querySelector('h2');
      const panel = document.querySelector('section');
      const [pin, next] = document.querySelectorAll('button');
      let index = seed % 2, pinned;
      title.textContent = names[index];
      next.onclick = () => {
        pin.disabled = next.disabled = true;
        index = (index + 1) % names.length;
        title.textContent = names[index];
        panel.animate([{ opacity: 0.2, transform: 'translateX(45px)' }, { opacity: 1, transform: 'translateX(0)' }],
          210 + seed % 140).finished.then(() => {
          if (title.textContent === 'Mountain') mark('visible', 'Mountain');
          pin.disabled = next.disabled = false;
        });
      };
      pin.onclick = () => {
        pinned = names[index];
        document.querySelector('p').textContent = pinned + ' pinned';
        if (pinned === 'Mountain') mark('acted', 'Mountain');
      };
      return { check: () => pinned === 'Mountain' };
    },
  },
  { id: 'dev-gtk-toast', category: 'toast', engine: 'desktop', goal: 'Save the draft and report the temporary reference shown in the notification.' },
  { id: 'dev-gtk-hover', category: 'hover menu', engine: 'desktop', goal: 'Hover over More actions and choose Export text from the menu.' },
  { id: 'dev-gtk-drag', category: 'drag to target', engine: 'desktop', goal: 'Drag the blue Source tile onto the Drop zone.' },
  { id: 'dev-gtk-confirm', category: 'timed confirmation', engine: 'desktop', goal: 'Start a transfer and approve it within 2 seconds.' },
  { id: 'dev-gtk-loading', category: 'late list', engine: 'desktop', goal: 'Load records and open the record named Orchid.' },
].map(task => ({ ...task, split: 'development' }));
