// An image in the text (ADR-0022, Decision 4): shown from a `blob:` URL the page makes, else as its Markdown.
import { writeFromEdit } from "@reqseq/core/markdown-edit";
import type { NodeViewConstructor } from "prosemirror-view";
import { h } from "../dom.js";

/** Gives the image at `address`, as the Markdown has it, as a `blob:` URL; undefined when it cannot be shown. */
export type ReadImage = (address: string) => Promise<string | undefined>;

/** The view of an image, which `read` finds; the URL is revoked once the image has loaded. */
export const imageView =
  (read: ReadImage | undefined): NodeViewConstructor =>
  (node) => {
    const { address, alt } = node.attrs as { readonly address: string; readonly alt: string };
    const piece = { kind: "image", address, alt, marks: [], link: null } as const;
    const { edit } = writeFromEdit("", [{ from: null, type: "paragraph", pieces: [piece] }]);
    const dom = h("span", { class: "me-image" }, edit.source);
    let isGone = false;
    const show = async (): Promise<void> => {
      const src = await read?.(address);
      if (src?.startsWith("blob:") !== true) {
        return;
      }
      if (isGone) {
        URL.revokeObjectURL(src);
        return;
      }
      const image = h("img", { src, alt });
      const revoke = (): void => {
        URL.revokeObjectURL(src);
      };
      image.addEventListener("load", revoke, { once: true });
      image.addEventListener("error", revoke, { once: true });
      dom.replaceChildren(image);
    };
    // An image that cannot be read stays its Markdown.
    show().catch(() => undefined);
    return {
      dom,
      ignoreMutation: () => true,
      destroy: () => {
        isGone = true;
      },
    };
  };
