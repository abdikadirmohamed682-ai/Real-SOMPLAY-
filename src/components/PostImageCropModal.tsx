import {
  SquareImageCropModal,
  type CropConfirmResult,
  type CropState,
} from './SquareImageCropModal';
import { useCustomerI18n } from '../context/LanguageContext';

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
  const { t } = useCustomerI18n();
  return (
    <SquareImageCropModal
      open={open}
      sourceFile={sourceFile}
      initialState={initialState}
      title="Adjust Image"
      subtitle={t('postCropSubtitle')}
      confirmLabel="Apply Crop"
      defaultOutputName="somplay-post"
      fitMode="contain"
      backgroundColor="#000000"
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}
