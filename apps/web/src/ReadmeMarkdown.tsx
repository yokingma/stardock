import Markdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";

interface Props { markdown: string; repositoryUrl: string }

function resolveReadmeUrl(url: string, key: string, repositoryUrl: string): string | undefined {
  const safe = defaultUrlTransform(url);
  if (!safe) return undefined;
  if (/^[a-z][a-z\d+.-]*:/i.test(safe) || safe.startsWith("//")) return safe;
  const repository = repositoryUrl.replace(/\/$/, "");
  if (safe.startsWith("#")) return `${repository}${safe}`;
  if (safe.startsWith("/")) return new URL(safe, repository).href;
  const base = key === "src"
    ? `${repository.replace("https://github.com/", "https://raw.githubusercontent.com/")}/HEAD/`
    : `${repository}/blob/HEAD/`;
  try { return new URL(safe, base).href; }
  catch { return undefined; }
}

export default function ReadmeMarkdown({ markdown, repositoryUrl }: Props) {
  return <div className="readme-markdown">
    <Markdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeRaw, rehypeSanitize]}
      urlTransform={(url, key) => resolveReadmeUrl(url, key, repositoryUrl)}
      components={{
        a: ({ href, children, title }) => <a href={href} title={title} target="_blank" rel="noreferrer">{children}</a>,
        img: ({ src, alt, title, width, height }) => <img src={src} alt={alt ?? ""} title={title} width={width} height={height} loading="lazy" decoding="async" referrerPolicy="no-referrer" />,
        table: ({ children }) => <div className="readme-table" role="region" aria-label="README 表格" tabIndex={0}><table>{children}</table></div>,
      }}>
      {markdown}
    </Markdown>
  </div>;
}
