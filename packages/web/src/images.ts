// The images of an element: `element.addAttachment` copies one into the workspace, from its bytes and never from a local
// path, and `element.readImage` gives the bytes of one its text shows.
import type { OutputOf } from "./api.js";
import { call } from "./api.js";

/** The element an image belongs to. */
export interface ImageOwner {
  readonly id: string;
  readonly repository?: string | undefined;
  readonly file?: string | undefined;
}

const inputOf = ({
  id,
  repository,
  file,
}: ImageOwner): { ref: string; repository?: string; file?: string } => ({
  ref: id,
  ...(repository === undefined ? {} : { repository }),
  ...(file === undefined ? {} : { file }),
});

export const IMAGES = ".avif,.bmp,.gif,.jpeg,.jpg,.png,.svg,.webp";

/** Whether `file` is an image the workspace takes, by its type or name. */
export const isImage = (file: File): boolean =>
  file.type.startsWith("image/") || /\.(avif|bmp|gif|jpe?g|png|svg|webp)$/i.test(file.name);

const base64Of = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = typeof reader.result === "string" ? reader.result : "";
      resolve(url.slice(url.indexOf(",") + 1));
    };
    reader.onerror = () => {
      reject(reader.error ?? new Error(`${file.name} could not be read`));
    };
    reader.readAsDataURL(file);
  });

/** Copies `file` into the workspace for the element; the answer has its Markdown. */
export const addImage = async (owner: ImageOwner, file: File): Promise<OutputOf<"element.addAttachment">> =>
  call("element.addAttachment", { ...inputOf(owner), content: await base64Of(file), name: file.name });

/** The image at `destination`, as the Markdown names it, as a `blob:` URL the caller revokes. */
export async function readImage(owner: ImageOwner, destination: string): Promise<string> {
  const { content, mediaType } = await call("element.readImage", { ...inputOf(owner), destination });
  const binary = atob(content);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return URL.createObjectURL(new Blob([bytes], { type: mediaType }));
}
