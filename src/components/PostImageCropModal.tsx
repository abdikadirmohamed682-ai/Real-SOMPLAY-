import {
  SquareImageCropModal,
  type CropConfirmResult,
  type CropState,
} from './SquareImageCropModal';

export type { CropConfirmResult, CropState };

interface PostImageCropModalProps {
  open: boolean;
  sourceFile: File | null;
  initialState?: CropState | null;
  onCancel: () => void;
  onConfirm: (result: CropConfirmResult) => void;
}

export function PostImageCropModal({
  open,
  sourceFile,
  initialState = null,
  onCancel,
  onConfirm,
}: PostImageCropModalProps) {
  return (
    <SquareImageCropModal
      open={open}
      sourceFile={sourceFile}
      initialState={initialState}
      title="Adjust Image"
      subtitle="Fixed 1:1 square community post frame"
      confirmLabel="Apply Crop"
      defaultOutputName="somplay-post"
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}
