(() => {
  const root = document.documentElement;

  // Restore saved style/theme preference
  const savedStyle = localStorage.getItem('moxu_site_style');
  const savedTheme = localStorage.getItem('moxu_site_theme');
  if (savedStyle === 'craft' || savedStyle === 'swiss') {
    root.setAttribute('data-style', savedStyle);
  }
  if (savedTheme === 'dark' || savedTheme === 'light') {
    root.setAttribute('data-theme', savedTheme);
  }

  function syncStyleButtons() {
    const cur = root.getAttribute('data-style') || 'swiss';
    document.querySelectorAll('[data-set-style]').forEach((btn) => {
      const target = btn.getAttribute('data-set-style');
      btn.classList.toggle('active', target === cur);
      const badge = btn.querySelector('.theme-badge');
      if (badge) {
        badge.textContent = target === cur ? '当前风格' : '点击体验';
      }
    });
  }

  document.querySelectorAll('[data-set-style]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.getAttribute('data-set-style') === 'craft' ? 'craft' : 'swiss';
      root.setAttribute('data-style', next);
      localStorage.setItem('moxu_site_style', next);
      syncStyleButtons();
    });
  });
  syncStyleButtons();

  const themeToggle = document.getElementById('themeToggle');
  if (themeToggle) {
    themeToggle.addEventListener('click', () => {
      const next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      localStorage.setItem('moxu_site_theme', next);
    });
  }

  // Interactive Hero Workbench Demo
  const DEMO_VERSIONS = {
    v1: {
      banner: 'v1 · Claude · 14:12 初稿起草',
      fileChip: '.docx · 36.4 KB',
      para1:
        '压水堆堆芯温度升高时，燃料温度变化引起共振吸收增宽（多普勒效应），慢化剂密度下降则影响热中子慢化，两者共同决定反应性反馈：',
      para2:
        '初稿阶段先列出基本物理定义与符号说明，待补充 POAH 临界工况与实验数据验证。',
    },
    v2: {
      banner: 'v2 · Antigravity · 14:58 补全推导与 OMML 公式',
      fileChip: '.docx · 43.8 KB',
      para1:
        '在压水堆常规运行中，温度效应主要由燃料温度变化引起的多普勒效应与慢化剂温度变化引起的慢化剂效应组成，其总和定义为等温温度系数：',
      para2:
        '在低于 POAH 点的热备用工况下，可通过外部调节蒸汽发生器阀门改变冷却剂温度，从而精确测定总温度系数。',
    },
    v3: {
      banner: 'v3 · Antigravity · 已锁定为当前正式版',
      fileChip: '.docx · 42.1 KB',
      para1:
        '在压水堆运行中，温度效应主要由燃料温度变化引起的多普勒效应与慢化剂温度变化引起的慢化剂效应两部分组成，其总和构成等温温度系数：',
      para2:
        '当回路可溶硼浓度保持在安全上限以内时，负温度反馈使堆芯在升温瞬间自动引入负反应性，保障系统固有安全。',
    },
  };

  const panes = {
    preview: document.getElementById('demoPanePreview'),
    diff: document.getElementById('demoPaneDiff'),
    rename: document.getElementById('demoPaneRename'),
  };

  function setDemoTab(tab) {
    document.querySelectorAll('[data-demo-tab]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-demo-tab') === tab);
    });
    Object.entries(panes).forEach(([key, el]) => {
      if (el) el.classList.toggle('hidden', key !== tab);
    });
  }

  document.querySelectorAll('[data-demo-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.getAttribute('data-demo-tab') || 'preview';
      setDemoTab(tab);
    });
  });

  document.querySelectorAll('[data-demo-ver]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ver = btn.getAttribute('data-demo-ver') || 'v3';
      const data = DEMO_VERSIONS[ver];
      if (!data) return;
      document.querySelectorAll('[data-demo-ver]').forEach((n) => {
        n.classList.toggle('active', n === btn);
      });
      const bannerEl = document.getElementById('demoVerBanner');
      const chipEl = document.getElementById('demoFileChip');
      const p1 = document.getElementById('demoDocPara1');
      const p2 = document.getElementById('demoDocPara2');
      if (bannerEl) bannerEl.textContent = data.banner;
      if (chipEl) chipEl.textContent = data.fileChip;
      if (p1) p1.textContent = data.para1;
      if (p2) p2.textContent = data.para2;
      setDemoTab('preview');
    });
  });

  // Rename & Send interactive preview
  const renameInput = document.getElementById('demoRenameInput');
  const renameResult = document.getElementById('demoRenameResult');

  function updateRenamePreview() {
    if (!renameInput || !renameResult) return;
    const val = (renameInput.value || '').trim() || '实验报告5-反应堆温度效应分析';
    renameResult.textContent = `将复制：${val}.docx（微信 Ctrl+V 直发）`;
  }

  if (renameInput) {
    renameInput.addEventListener('input', updateRenamePreview);
  }

  document.querySelectorAll('[data-demo-tpl]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.getAttribute('data-demo-tpl') || '';
      if (renameInput) {
        renameInput.value = val;
        updateRenamePreview();
      }
      document.querySelectorAll('[data-demo-tpl]').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
    });
  });

  // Deployment tabs
  const deployPanes = {
    docker: document.getElementById('deployPaneDocker'),
    desktop: document.getElementById('deployPaneDesktop'),
    mcp: document.getElementById('deployPaneMcp'),
  };

  document.querySelectorAll('[data-deploy-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.getAttribute('data-deploy-tab') || 'docker';
      document.querySelectorAll('[data-deploy-tab]').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      Object.entries(deployPanes).forEach(([k, el]) => {
        if (el) el.classList.toggle('hidden', k !== tab);
      });
    });
  });

  // Copy buttons
  document.querySelectorAll('[data-copy-target]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const targetId = btn.getAttribute('data-copy-target');
      const codeEl = targetId ? document.getElementById(targetId) : null;
      if (!codeEl) return;
      try {
        await navigator.clipboard.writeText(codeEl.textContent || '');
        const prev = btn.textContent;
        btn.textContent = '已复制 ✓';
        setTimeout(() => {
          btn.textContent = prev;
        }, 1600);
      } catch {
        // fallback ignore
      }
    });
  });
})();
