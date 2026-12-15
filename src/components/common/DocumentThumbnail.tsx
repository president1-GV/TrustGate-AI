import * as React from "react";
import { FileText } from "lucide-react";
import { cn } from "@/lib/utils";

interface DocumentThumbnailProps {
  src?: string | null;
  alt: string;
  className?: string;
}

/**
 * Renders a live document thumbnail or a clean non-broken placeholder when
 * a live database record has no stored capture or fails to load.
 */
export function DocumentThumbnail({ src, alt, className }: DocumentThumbnailProps) {
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <div
        title="No stored capture image"
        className={cn(
          "h-9 w-14 rounded border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900/80 flex items-center justify-center text-slate-400 dark:text-slate-500 shadow-2xs",
          className
        )}
      >
        <FileText className="h-3.5 w-3.5 opacity-60" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      className={cn(
        "h-9 w-14 object-cover rounded border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 shadow-2xs",
        className
      )}
      onError={() => setFailed(true)}
    />
  );
}
