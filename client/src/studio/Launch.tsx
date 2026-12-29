import { lazy, Suspense, useState } from "react";
import { createPortal } from "react-dom";

const Studio = lazy(() => import("./Studio"));

export interface StudioProps {
  owner: string;
  video?: File;
  start?: number;
  image?: File | null;
  apply?: (file: File) => void;
}

export default function Launch({ disabled, ...props }: StudioProps & { disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="btn" disabled={disabled} onClick={() => setOpen(true)}>
      {props.video ? "Edit in Studio" : "Thumbnail Studio"}
    </button>
    {open && createPortal(<Suspense fallback={<div role="status">Loading Studio…</div>}>
      <Studio {...props} apply={disabled ? undefined : props.apply} close={() => setOpen(false)} />
    </Suspense>, document.body)}
  </>;
}
