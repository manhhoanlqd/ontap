import React, { useMemo } from 'react';
import katex from 'katex';

interface MathTextProps {
  text: string;
  className?: string;
}

interface Segment {
  kind: 'text' | 'inline' | 'display';
  value: string;
}

function tokenizeMath(input: string): Segment[] {
  const segments: Segment[] = [];
  const regex = /(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ kind: 'text', value: input.slice(lastIndex, match.index) });
    }
    const token = match[0];
    if (token.startsWith('$$') && token.endsWith('$$')) {
      segments.push({ kind: 'display', value: token.slice(2, -2).trim() });
    } else {
      segments.push({ kind: 'inline', value: token.slice(1, -1).trim() });
    }
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < input.length) {
    segments.push({ kind: 'text', value: input.slice(lastIndex) });
  }
  return segments;
}

/**
 * Renders Vietnamese academic prose with KaTeX math expressions ($...$ and $$...$$).
 * Regular prose is rendered strictly as React text nodes (no raw HTML injection).
 * Math tokens are rendered via KaTeX with `trust: false` and `strict: false`.
 */
export const MathText: React.FC<MathTextProps> = ({ text, className = '' }) => {
  const segments = useMemo(() => tokenizeMath(text || ''), [text]);

  return (
    <span className={`whitespace-pre-line ${className}`}>
      {segments.map((seg, idx) => {
        if (seg.kind === 'text') {
          return <React.Fragment key={idx}>{seg.value}</React.Fragment>;
        }
        try {
          const rendered = katex.renderToString(seg.value, {
            displayMode: seg.kind === 'display',
            throwOnError: false,
            trust: false,
            strict: false,
          });
          return (
            <span
              key={idx}
              className={seg.kind === 'display' ? 'block my-2 overflow-x-auto' : 'inline-block align-middle mx-0.5'}
              dangerouslySetInnerHTML={{ __html: rendered }}
            />
          );
        } catch {
          return (
            <code key={idx} className="font-mono text-sm">
              {seg.value}
            </code>
          );
        }
      })}
    </span>
  );
};
