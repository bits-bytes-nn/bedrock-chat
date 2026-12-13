import rehypeDisplayMath from '../utils/rehypeDisplayMath';
import {
  citedSourceIds,
  endsInsideLiteral,
  isCitedSource,
  literalRanges,
  replaceCitations,
} from '../utils/CitationUtils';
import React, { ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { BaseProps } from '../@types/common';
import Markdown, { MarkdownHooks, Options as MarkdownOptions } from 'react-markdown';
// Languages are loaded on first use instead of bundling all of them.
import { PrismAsyncLight as SyntaxHighlighter } from 'react-syntax-highlighter';
import { vscDarkPlus } from 'react-syntax-highlighter/dist/esm/styles/prism';
import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';
import ButtonDownload from './ButtonDownload';
import ButtonCopy from './ButtonCopy';
import { RelatedDocument } from '../@types/conversation';
import { twMerge } from 'tailwind-merge';
import { useTranslation } from 'react-i18next';
import { create } from 'zustand';
import { produce } from 'immer';
import rehypeExternalLinks, { Options as RehypeExternalLinksOptions } from 'rehype-external-links';
import rehypeKatex from 'rehype-katex';
import type { RehypeMermaidOptions } from 'rehype-mermaid';
import remarkMath from 'remark-math';
import 'katex/dist/katex.min.css';
import { onlyText } from 'react-children-utilities';
import RelatedDocumentViewer from './RelatedDocumentViewer';
import {
  endsInsideMath,
  isInlineImageSource,
  normalizeMathDelimiters,
} from '../utils/MarkdownUtils';

type Props = BaseProps & {
  children: string;
  isStreaming?: boolean;
  relatedDocuments?: RelatedDocument[];
  messageId: string;
};

const useRelatedDocumentsState = create<{
  relatedDocuments: {
    [key: string]: RelatedDocument;
  };
  setRelatedDocument: (key: string, relatedDocument: RelatedDocument) => void;
  resetRelatedDocument: (key: string) => void;
}>((set, get) => ({
  relatedDocuments: {},
  setRelatedDocument: (key, relatedDocument) => {
    set({
      relatedDocuments: produce(get().relatedDocuments, (draft) => {
        draft[key] = relatedDocument;
      }),
    });
  },
  resetRelatedDocument: (key) => {
    set({
      relatedDocuments: produce(get().relatedDocuments, (draft) => {
        delete draft[key];
      }),
    });
  },
}));

const RelatedDocumentLink: React.FC<{
  relatedDocument?: RelatedDocument;
  sourceId: string;
  linkId: string;
  children: ReactNode;
}> = (props) => {
  const { relatedDocuments, setRelatedDocument, resetRelatedDocument } = useRelatedDocumentsState();

  return (
    <>
      <button
        type="button"
        disabled={props.relatedDocument == null}
        className={twMerge(
          'mx-0.5 inline font-medium underline',
          props.relatedDocument != null
            ? 'cursor-pointer text-aws-sea-blue-light dark:text-aws-link-dark hover:text-aws-sea-blue-hover-light dark:hover:text-aws-sea-blue-hover-dark'
            : 'cursor-not-allowed text-gray'
        )}
        onClick={() => {
          // Disabled without a document.
          setRelatedDocument(props.linkId, props.relatedDocument!);
        }}>
        {props.children}
      </button>

      {relatedDocuments[props.linkId] && (
        <RelatedDocumentViewer
          relatedDocument={relatedDocuments[props.linkId]}
          onClick={() => {
            resetRelatedDocument(props.linkId);
          }}
        />
      )}
    </>
  );
};

const ChatMessageMarkdown: React.FC<Props> = ({
  className,
  children,
  isStreaming,
  relatedDocuments,
  messageId,
}) => {
  const { t } = useTranslation();
  // While the related documents load, every [^id] outside code counts.
  const isSource = useMemo(
    () => isCitedSource(relatedDocuments, messageId),
    [relatedDocuments, messageId]
  );
  const normalized = useMemo(() => normalizeMathDelimiters(children), [children]);

  const chatWaitingSymbol = useMemo(() => t('app.chatWaitingSymbol'), [t]);
  const { text, sourceIds } = useMemo(() => {
    // A citation still being streamed shows as its start only.
    const textRemovedIncompleteCitation = isStreaming
      ? normalized.replace(/\[\^[^\]\s]*?$/, '[^')
      : normalized;
    // One parse for the citations and the cursor: a long answer is rendered
    // again for every streamed chunk.
    const ranges = literalRanges(textRemovedIncompleteCitation);
    const sourceIds = citedSourceIds(textRemovedIncompleteCitation, isSource, ranges);
    let textReplacedSourceId = replaceCitations(
      textRemovedIncompleteCitation,
      isSource,
      (sourceId) => `[^${sourceIds.indexOf(sourceId) + 1}]`,
      ranges
    );

    // At the end of code or math, the cursor would be rendered as part of it.
    // Citations are replaced outside code and math only, so the ranges still
    // tell where the text ends.
    if (
      isStreaming &&
      !endsInsideLiteral(textRemovedIncompleteCitation, ranges) &&
      // Inline $$ still open: not math for the parser until it closes.
      !endsInsideMath(textReplacedSourceId)
    ) {
      textReplacedSourceId += chatWaitingSymbol;
    }

    // Default Footnote link is not shown, so set dummy definitions. They go
    // first: at the end, an open code block or $$ would take them in. A link
    // definition (not rendered) ends them, or an indented first line of the
    // answer would become part of the last definition.
    if (sourceIds.length > 0) {
      textReplacedSourceId = `${sourceIds.map((_, index) => `[^${index + 1}]: dummy`).join('\n')}\n\n[end-of-footnotes]: #\n\n${textReplacedSourceId}`;
    }

    return { text: textReplacedSourceId, sourceIds };
  }, [normalized, isStreaming, isSource, chatWaitingSymbol]);

  type RemarkPlugins = Exclude<MarkdownOptions['remarkPlugins'], null | undefined>
  const remarkPlugins = useMemo((): RemarkPlugins => [
    remarkGfm,
    remarkBreaks,
    // Only $$ starts math, so prices and shell variables such as $HOME stay as text.
    [remarkMath, { singleDollarTextMath: false }],
  ], []);

  type RehypePlugins = Exclude<MarkdownOptions['rehypePlugins'], null | undefined>
  const rehypePlugins = useMemo((): RehypePlugins => [
    rehypeDisplayMath,
    rehypeKatex,
    [
      rehypeExternalLinks, {
        target: '_blank',
        properties: { style: 'word-break: break-word;' },
      } as const satisfies RehypeExternalLinksOptions,
    ],
  ], []);

  // Mermaid is large, so load it only for messages that contain a diagram.
  const hasMermaid = /^(```|~~~)mermaid/m.test(children);
  const [rehypeMermaid, setRehypeMermaid] = useState<
    typeof import('rehype-mermaid').default | null
  >(null);
  useEffect(() => {
    if (hasMermaid && rehypeMermaid === null) {
      import('rehype-mermaid').then((module) =>
        setRehypeMermaid(() => module.default)
      );
    }
  }, [hasMermaid, rehypeMermaid]);

  const rehypeAsyncPlugins = useMemo((): RehypePlugins => rehypeMermaid === null ? rehypePlugins : [
    ...rehypePlugins,
    [
      rehypeMermaid, {
        errorFallback: (_element, diagram, error) => (
          {
            type: "element",
            tagName: "pre",
            properties: {
              className: "p-3 space-y-1",
            },
            children: [
              {
                type: "element",
                tagName: "div",
                properties: {
                  className: "p-2 bg-[#1e1e1e] font-mono text-[13px] text-[#d4d4d4] leading-[1.3] whitespace-pre-wrap break-all",
                },
                children: [
                  {
                    type: "text",
                    value: diagram,
                  },
                ],
              },
              {
                type: "element",
                tagName: 'div',
                properties: {
                  className: "text-sm font-bold text-red dark:text-red-400",
                },
                children: [
                  {
                    type: "text",
                    value: t("error.invalidMermaidFormat"),
                  },
                ],
              },
              {
                type: "element",
                tagName: "div",
                properties: {
                  className: "p-2 border text-sm rounded-sm text-red/80 dark:text-red-400/80",
                },
                children: [
                  {
                    type: "text",
                    value: `${error}`,
                  },
                ],
              },
            ],
          }
        ),
      } as const satisfies RehypeMermaidOptions,
    ],
  ], [rehypePlugins, rehypeMermaid, t]);

  type Components = Exclude<MarkdownOptions['components'], null | undefined>
  type CodeComponent = Exclude<Components['code'], keyof JSX.IntrinsicElements | undefined>;
  const Code = useCallback<CodeComponent>(function ({ node: _node, className, children, ref: _ref, ...props }) {
    const language = /language-(\S+)/.exec(className || '')?.[1];
    const rawText = onlyText(children);
    // A fenced block ends with a newline in the tree; inline code never does.
    const isBlock = language !== undefined || rawText.endsWith('\n');
    const codeText = rawText.replace(/\n$/, '');

    return isBlock ? (
      <CopyToClipboard codeText={codeText} language={language}>
        <SyntaxHighlighter
          {...props}
          children={codeText}
          style={vscDarkPlus}
          language={language ?? 'text'}
          PreTag="div"
          wrapLongLines={true}
          customStyle={{
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            overflowWrap: 'break-word',
            maxWidth: '100%',
            margin: 0,
            fontSize: '0.875rem',
            lineHeight: 1.6,
          }}
          className="code-block-wrap"
        />
      </CopyToClipboard>
    ) : (
      <code {...props} className={className}>
        {children}
      </code>
    );
  }, []);

  type SupComponent = Exclude<Components['sup'], keyof JSX.IntrinsicElements | undefined>;
  const Sup = useCallback<SupComponent>(function ({ className, children }) {
    // Footnote's Link is replaced with a component that displays the Reference document
    return (
      <sup className={className}>
        {
          React.Children.map(children, (child, idx) => {
            if (child != null && typeof child === 'object' && 'props' in child && child.props['data-footnote-ref']) {
              const href: string = child.props.href ?? '';
              if (/#user-content-fn-[\d]+/.test(href ?? '')) {
                const docNo = Number.parseInt(
                  href.replace('#user-content-fn-', '')
                );
                const sourceId = sourceIds[docNo - 1];
                const relatedDocument = relatedDocuments?.find(document => (
                  document.sourceId === sourceId || document.sourceId === `${messageId}@${sourceId}`
                ));

                const refNo = child.props.children[0];
                return (
                  <RelatedDocumentLink
                    key={`${idx}-${docNo}`}
                    linkId={`${messageId}-${idx}-${docNo}`}
                    relatedDocument={relatedDocument}
                    sourceId={sourceId}
                  >
                    [{refNo}]
                  </RelatedDocumentLink>
                );
              }
            }
            return child;
          })
        }
      </sup>
    );
  }, [messageId, relatedDocuments, sourceIds]);

  type SectionComponent = Exclude<Components['section'], keyof JSX.IntrinsicElements | undefined>;
  const Section = useCallback<SectionComponent>(function ({ className, children, ...props }) {
    // Normal Footnote not shown for RAG reference documents
    if ('data-footnotes' in props && props['data-footnotes']) {
      return null;
    } else {
      return <section className={className}>{children}</section>;
    }
  }, []);

  const components = useMemo((): Components => ({
    code: Code,
    sup: Sup,
    section: Section,
    // Remote images would load as soon as they are rendered, so a prompt-injected
    // answer could send conversation data to any server in the image URL. They are
    // shown as links that the user can open.
    img: ({ node: _node, src, alt, ...props }) => {
      if (isInlineImageSource(src)) {
        return <img src={src} alt={alt} {...props} />;
      }
      // react-markdown removes unsafe URLs, which leaves an empty source.
      if (!src) {
        return <>{alt}</>;
      }
      return (
        <a href={src} target="_blank" rel="noopener noreferrer nofollow">
          {alt || src}
        </a>
      );
    },
    // Wide tables scroll instead of widening the message.
    table: ({ node: _node, ...props }) => (
      <div className="overflow-x-auto">
        <table {...props} />
      </div>
    ),
  }), [Code, Sup, Section]);

  return (
    <div className={twMerge(className, 'prose dark:prose-invert w-full wrap-break-word prose-code:before:content-none prose-code:after:content-none')}>
      {isStreaming ? (
        <Markdown
          children={text}
          remarkPlugins={remarkPlugins}
          rehypePlugins={rehypePlugins}
          components={components}
        />
      ) : (
        <MarkdownHooks
          children={text}
          remarkPlugins={remarkPlugins}
          rehypePlugins={rehypeAsyncPlugins}
          components={components}
          fallback={
            <Markdown
              children={text}
              remarkPlugins={remarkPlugins}
              rehypePlugins={rehypePlugins}
              components={components}
            />
          }
        />
      )}
    </div>
  );
};

const CopyToClipboard = ({
  children,
  codeText,
  language,
}: {
  children: React.ReactNode;
  codeText: string;
  language?: string;
}) => {
  // A header row, so that the buttons do not cover the first line of code.
  return (
    <div className="my-4 max-w-full overflow-hidden rounded-lg dark:border dark:border-white/15">
      <div className="flex items-center justify-between border-b border-white/10 bg-[#1e1e1e] px-3 py-0.5 text-xs text-[#d4d4d4]">
        <span>{language ?? ''}</span>
        <div className="flex gap-0">
          <ButtonDownload text={codeText} />
          <ButtonCopy text={codeText} />
        </div>
      </div>
      {children}
    </div>
  );
};

export default React.memo(ChatMessageMarkdown);
