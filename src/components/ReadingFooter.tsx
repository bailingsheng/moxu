import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { List, ChevronUp } from 'lucide-react';

import type { AppLocale } from '../types';

interface Props {
  locale?: AppLocale;
  viewport: React.RefObject<HTMLDivElement | null>;
  ext: string;
  raw: boolean;
  text: string;
  html: string;
}

export function ReadingFooter({ locale = 'zh-CN', viewport, ext, raw, text, html }: Props) {
  const isEn = locale === 'en';
  const [open, setOpen] = useState(false);
  const [headings, setHeadings] = useState<{ label: string; level: number; index: number }[]>([]);
  const [characters, setCharacters] = useState(0);
  const menu = useRef<HTMLDivElement>(null);
  const sheets = !raw && Boolean(html) && ext === '.xlsx';
  const slides = !raw && Boolean(html) && ext === '.pptx';
  const label = sheets
    ? isEn ? 'Sheets' : '工作表'
    : slides
      ? isEn ? 'Slides' : '幻灯片'
      : isEn ? 'Outline' : '目录';
  const selector = sheets ? '.moxu-sheet-title' : slides ? '.moxu-slide-card' : 'h1,h2,h3';

  useLayoutEffect(() => {
    const article = viewport.current?.querySelector('article');
    const nodes = article?.querySelectorAll<HTMLElement>(selector) ?? [];
    setHeadings(Array.from(nodes).map((h, index) => ({
      index,
      label: slides
        ? [`第 ${index + 1} 页`, h.querySelector('.moxu-slide-title')?.textContent?.trim()].filter(Boolean).join(' · ')
        : h.innerText.trim(),
      level: slides || sheets ? 1 : Number(h.tagName[1]),
    })).filter((h) => h.label));
    if (!sheets && !slides) {
      const visible = article?.innerText ?? text;
      setCharacters(Array.from(visible.replace(/\s/g, '')).length);
    }
    setOpen(false);
  }, [viewport, text, html, raw, selector, slides, sheets]);

  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => {
      if (!menu.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      setOpen(false);
      menu.current?.querySelector('button')?.focus();
    };
    document.addEventListener('keydown', escape);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('keydown', escape);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);

  const jump = (index: number) => {
    const heading = viewport.current?.querySelector('article')?.querySelectorAll(selector)[index];
    heading?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    setOpen(false);
    menu.current?.querySelector('button')?.focus({ preventScroll: true });
  };

  return (
    <footer className="reading-footer">
      <div className="popover-wrap" ref={menu}>
        <button className="btn-ghost" disabled={!headings.length} aria-expanded={open}
          title={headings.length ? (isEn ? 'Jump to section' : '跳转到章节') : (isEn ? 'No headings detected' : '未识别到标题')} onClick={() => setOpen(!open)}>
          <List size={15} />{label}{open && <ChevronUp size={12} />}
        </button>
        {open && (
          <nav className="reading-outline" aria-label={label}>
            {headings.map(({ label: title, index, level }) => (
              <button key={index} className="popover-item" title={title}
                style={{ paddingLeft: 12 + (level - 1) * 14 }}
                onClick={() => jump(index)}>{title}</button>
            ))}
          </nav>
        )}
      </div>
      <span title={sheets || slides ? (isEn ? 'Parsed items' : '已解析的内容') : (isEn ? 'Character count (excl. spaces)' : '正文字符数（不含空白）')}>
        {sheets
          ? isEn ? `${headings.length} sheets` : `${headings.length} 张工作表`
          : slides
            ? isEn ? `${headings.length} slides` : `${headings.length} 张幻灯片`
            : isEn ? `${characters.toLocaleString('en-US')} chars` : `${characters.toLocaleString('zh-CN')} 字`}
      </span>
    </footer>
  );
}
