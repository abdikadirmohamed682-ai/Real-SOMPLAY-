import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ImagePlus,
  Loader2,
  Plus,
  Save,
  Search,
  ShieldAlert,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { TrainingAttributeIcon } from '../components/TrainingAttributeIcon';
import {
  TrainingBannerControls,
  type BannerControlValues,
} from '../components/TrainingBannerControls';
import { useAuth } from '../context/AuthContext';
import { useDashboardI18n } from '../context/LanguageContext';
import type { DashboardMessageKey } from '../i18n/dashboard';
import {
  focusFieldAndScroll,
  handleSequentialFieldKeyDown,
} from '../lib/mobileFormNavigation';
import {
  clampBannerPosition,
  clampBannerScale,
  createTrainingPlayer,
  DEFAULT_BANNER_SETTINGS,
  DEFAULT_CARD_CATEGORY,
  deleteAllDemoTrainingPlayers,
  deleteTrainingPlayer,
  getCardCategoryLabel,
  getTrainingPlayersWithAttributes,
  normalizeBannerFit,
  normalizeCardCategory,
  savePlayerDevelopmentValues,
  subscribeToTrainingUpdates,
  toReadableTrainingError,
  TRAINING_CARD_CATEGORIES,
  TRAINING_ICON_OPTIONS,
  updateTrainingPlayer,
} from '../services/playerTraining';
import { removeTrainingPlayerImageByUrl } from '../services/storage';
import type {
  TrainingCardCategory,
  TrainingIconKey,
  TrainingPlayerAttribute,
  TrainingPlayerWithAttributes,
} from '../types/database';

interface PlayerTrainingAdminPageProps {
  initialPlayerId?: string | null;
  onBack: () => void;
  onSelectPlayerDetail: (playerId: string) => void;
}

type AdminMode = 'list' | 'create' | 'edit';
type DevelopmentValueRecord = Record<TrainingIconKey, string>;

const TRAINING_ATTR_LABEL_KEYS: Record<TrainingIconKey, DashboardMessageKey> = {
  shooting: 'trainAttrShooting',
  passing: 'trainAttrPassing',
  dribbling: 'trainAttrDribbling',
  dexterity: 'trainAttrDexterity',
  lower_body: 'trainAttrLowerBody',
  aerial: 'trainAttrAerial',
  defending: 'trainAttrDefending',
  gk1: 'trainAttrGk1',
  gk2: 'trainAttrGk2',
  gk3: 'trainAttrGk3',
};

const DEFAULT_CREATE_VALUES: DevelopmentValueRecord = {
  shooting: '8',
  passing: '8',
  dribbling: '8',
  dexterity: '8',
  lower_body: '8',
  aerial: '8',
  defending: '8',
  gk1: '4',
  gk2: '4',
  gk3: '4',
};

function clampAttributeValue(raw: string | number): number {
  const parsed = typeof raw === 'number' ? raw : Number.parseInt(raw, 10);
  if (Number.isNaN(parsed)) return 0;
  return Math.max(0, Math.min(99, parsed));
}

function buildValueRecordFromAttributes(
  attributes: TrainingPlayerAttribute[]
): DevelopmentValueRecord {
  const byKey = new Map<TrainingIconKey, number>();
  for (const attr of attributes) {
    if (!byKey.has(attr.icon_key)) {
      byKey.set(attr.icon_key, attr.value);
    }
  }
  const record = {} as DevelopmentValueRecord;
  for (const opt of TRAINING_ICON_OPTIONS) {
    const val = byKey.get(opt.key);
    record[opt.key] = val !== undefined ? String(val) : '0';
  }
  return record;
}

function createDefaultBannerValues(): BannerControlValues {
  return {
    fit: DEFAULT_BANNER_SETTINGS.banner_fit,
    posX: DEFAULT_BANNER_SETTINGS.banner_pos_x,
    posY: DEFAULT_BANNER_SETTINGS.banner_pos_y,
    scale: DEFAULT_BANNER_SETTINGS.banner_scale,
  };
}

export function PlayerTrainingAdminPage({
  initialPlayerId = null,
  onBack,
  onSelectPlayerDetail,
}: PlayerTrainingAdminPageProps) {
  const { user, isAdmin, isTrainingStaff } = useAuth();
  const { dir, td } = useDashboardI18n(isAdmin ? 'admin' : 'employee');

  const openedDirectForPlayerRef = useRef<string | null>(initialPlayerId);
  const [players, setPlayers] = useState<TrainingPlayerWithAttributes[]>([]);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<AdminMode>(initialPlayerId ? 'edit' : 'list');
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(
    initialPlayerId
  );
  const [searchQuery, setSearchQuery] = useState('');

  // Shared Feedback
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create Form State (completely isolated from existing players list)
  const [newName, setNewName] = useState('');
  const [newCategory, setNewCategory] = useState<TrainingCardCategory>(
    DEFAULT_CARD_CATEGORY
  );
  const [newRating, setNewRating] = useState('');
  const [newPosition, setNewPosition] = useState('');
  const [newImageFile, setNewImageFile] = useState<File | null>(null);
  const [newImagePreview, setNewImagePreview] = useState<string | null>(null);
  const [newBannerFile, setNewBannerFile] = useState<File | null>(null);
  const [newBannerPreview, setNewBannerPreview] = useState<string | null>(null);
  const [newBanner, setNewBanner] = useState<BannerControlValues>(
    createDefaultBannerValues
  );
  const [newValues, setNewValues] = useState<DevelopmentValueRecord>({
    ...DEFAULT_CREATE_VALUES,
  });
  const [creating, setCreating] = useState(false);

  // Edit Form State
  const [editName, setEditName] = useState('');
  const [editCategory, setEditCategory] = useState<TrainingCardCategory>(
    DEFAULT_CARD_CATEGORY
  );
  const [editRating, setEditRating] = useState('');
  const [editPosition, setEditPosition] = useState('');
  const [editImageFile, setEditImageFile] = useState<File | null>(null);
  const [editImagePreview, setEditImagePreview] = useState<string | null>(null);
  const [editBannerFile, setEditBannerFile] = useState<File | null>(null);
  const [editBannerPreview, setEditBannerPreview] = useState<string | null>(null);
  const [removeEditBanner, setRemoveEditBanner] = useState(false);
  const [editBanner, setEditBanner] = useState<BannerControlValues>(
    createDefaultBannerValues
  );
  const [editValues, setEditValues] = useState<DevelopmentValueRecord>(() =>
    buildValueRecordFromAttributes([])
  );
  const [savingPlayer, setSavingPlayer] = useState(false);
  const [savingValues, setSavingValues] = useState(false);
  const [confirmDeletePlayer, setConfirmDeletePlayer] = useState(false);
  const [deletingPlayer, setDeletingPlayer] = useState(false);
  const [confirmClearDemo, setConfirmClearDemo] = useState(false);
  const [clearingDemo, setClearingDemo] = useState(false);
  const [editImgPreviewFailed, setEditImgPreviewFailed] = useState(false);
  const [failedThumbIds, setFailedThumbIds] = useState<Record<string, boolean>>(
    {}
  );

  const syncedPlayerIdRef = useRef<string | null>(null);
  const newNameInputRef = useRef<HTMLInputElement | null>(null);
  const editNameInputRef = useRef<HTMLInputElement | null>(null);
  const modeRef = useRef<AdminMode>(mode);
  modeRef.current = mode;
  const dirtyListRef = useRef(false);

  const loadPlayers = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const list = await getTrainingPlayersWithAttributes();
        setPlayers(list);
        setFailedThumbIds({});
      } catch (err) {
        setError(toReadableTrainingError(err, td('trainingErrUnableLoad')));
      } finally {
        setLoading(false);
      }
    },
    [td]
  );

  useEffect(() => {
    if (isTrainingStaff) {
      void loadPlayers(false);
    } else {
      setLoading(false);
    }
  }, [isTrainingStaff, loadPlayers]);

  useEffect(() => {
    if (!isTrainingStaff) return;
    return subscribeToTrainingUpdates(() => {
      if (modeRef.current === 'create') {
        dirtyListRef.current = true;
        return;
      }
      void loadPlayers(true);
    });
  }, [isTrainingStaff, loadPlayers]);

  useEffect(() => {
    if (mode !== 'create' && dirtyListRef.current) {
      dirtyListRef.current = false;
      void loadPlayers(true);
    }
  }, [mode, loadPlayers]);

  const selectedPlayer =
    players.find((p) => p.id === selectedPlayerId) ?? null;

  useEffect(() => {
    if (!selectedPlayer) {
      syncedPlayerIdRef.current = null;
      return;
    }
    if (syncedPlayerIdRef.current !== selectedPlayer.id) {
      syncedPlayerIdRef.current = selectedPlayer.id;
      setEditName(selectedPlayer.name);
      setEditCategory(normalizeCardCategory(selectedPlayer.card_category));
      setEditRating(
        selectedPlayer.rating !== null && selectedPlayer.rating !== undefined
          ? String(selectedPlayer.rating)
          : ''
      );
      setEditPosition(selectedPlayer.player_position ?? '');
      setEditBanner({
        fit: normalizeBannerFit(selectedPlayer.banner_fit),
        posX: clampBannerPosition(selectedPlayer.banner_pos_x),
        posY: clampBannerPosition(selectedPlayer.banner_pos_y),
        scale: clampBannerScale(selectedPlayer.banner_scale),
      });
      setEditValues(buildValueRecordFromAttributes(selectedPlayer.attributes));
      setConfirmDeletePlayer(false);
      setEditImgPreviewFailed(false);
      setRemoveEditBanner(false);
    }
  }, [selectedPlayer]);

  // Clean up object URLs on change/unmount
  useEffect(() => {
    return () => {
      if (newImagePreview) URL.revokeObjectURL(newImagePreview);
    };
  }, [newImagePreview]);

  useEffect(() => {
    return () => {
      if (newBannerPreview) URL.revokeObjectURL(newBannerPreview);
    };
  }, [newBannerPreview]);

  useEffect(() => {
    return () => {
      if (editImagePreview) URL.revokeObjectURL(editImagePreview);
    };
  }, [editImagePreview]);

  useEffect(() => {
    return () => {
      if (editBannerPreview) URL.revokeObjectURL(editBannerPreview);
    };
  }, [editBannerPreview]);

  const filteredPlayers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return players;
    return players.filter((p) => {
      const catLabel = getCardCategoryLabel(p.card_category).toLowerCase();
      const pos = (p.player_position ?? '').toLowerCase();
      return (
        p.name.toLowerCase().includes(q) ||
        catLabel.includes(q) ||
        pos.includes(q)
      );
    });
  }, [players, searchQuery]);

  if (!user || !isTrainingStaff) {
    return (
      <div
        dir={dir}
        className="flex-1 flex flex-col bg-white md:rounded-2xl md:border md:border-black/[0.06] md:my-4 p-6 items-center justify-center text-center space-y-4"
      >
        <div className="w-12 h-12 rounded-2xl bg-red-50 text-[#D90429] flex items-center justify-center">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <h1 className="font-display text-lg font-bold text-[#111827]">
          {td('trainingStaffAccessRequired')}
        </h1>
        <p className="text-sm text-[#6B7280] max-w-sm">
          {td('trainingStaffAccessBody')}
        </p>
        <button
          type="button"
          onClick={onBack}
          className="min-h-[42px] px-5 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-sm font-semibold transition-colors"
        >
          {td('trainingBackToPage')}
        </button>
      </div>
    );
  }

  const handlePickNewImage = (file: File | null) => {
    if (newImagePreview) URL.revokeObjectURL(newImagePreview);
    setNewImageFile(file);
    setNewImagePreview(file ? URL.createObjectURL(file) : null);
  };

  const handlePickNewBanner = (file: File | null) => {
    if (newBannerPreview) URL.revokeObjectURL(newBannerPreview);
    setNewBannerFile(file);
    setNewBannerPreview(file ? URL.createObjectURL(file) : null);
  };

  const handlePickEditImage = (file: File | null) => {
    if (editImagePreview) URL.revokeObjectURL(editImagePreview);
    setEditImageFile(file);
    setEditImagePreview(file ? URL.createObjectURL(file) : null);
    setEditImgPreviewFailed(false);
  };

  const handlePickEditBanner = (file: File | null) => {
    if (editBannerPreview) URL.revokeObjectURL(editBannerPreview);
    setEditBannerFile(file);
    setEditBannerPreview(file ? URL.createObjectURL(file) : null);
    if (file) {
      setRemoveEditBanner(false);
    }
  };

  const resetCreateForm = () => {
    setNewName('');
    setNewCategory(DEFAULT_CARD_CATEGORY);
    setNewRating('');
    setNewPosition('');
    handlePickNewImage(null);
    handlePickNewBanner(null);
    setNewBanner(createDefaultBannerValues());
    setNewValues({ ...DEFAULT_CREATE_VALUES });
  };

  const cleanupUnusedStorageImage = async (
    targetUrl: string,
    excludePlayerId: string,
    alsoKeepUrls: string[] = []
  ): Promise<string | null> => {
    const cleanUrl = targetUrl.trim();
    if (!cleanUrl) return null;
    if (alsoKeepUrls.some((url) => url.trim() === cleanUrl)) return null;

    const stillReferenced = players.some(
      (p) =>
        p.id !== excludePlayerId &&
        (p.image_url.trim() === cleanUrl ||
          (p.banner_image_url ?? '').trim() === cleanUrl)
    );
    if (stillReferenced) return null;

    try {
      await removeTrainingPlayerImageByUrl(cleanUrl);
      return null;
    } catch (storageErr) {
      return td('trainingOldImageStorageErr', {
        err: toReadableTrainingError(storageErr, td('trainingErrDeleteFailed')),
      });
    }
  };

  const openCreateMode = () => {
    resetCreateForm();
    setError(null);
    setNotice(null);
    setSelectedPlayerId(null);
    setMode('create');
  };

  const openEditMode = (playerId: string) => {
    handlePickEditImage(null);
    handlePickEditBanner(null);
    setRemoveEditBanner(false);
    setError(null);
    setNotice(null);
    syncedPlayerIdRef.current = null;
    setSelectedPlayerId(playerId);
    setMode('edit');
  };

  const openListMode = () => {
    handlePickEditImage(null);
    handlePickEditBanner(null);
    setRemoveEditBanner(false);
    setSelectedPlayerId(null);
    setMode('list');
    setError(null);
  };

  const handleHeaderBack = () => {
    if (mode === 'create') {
      openListMode();
      setNotice(null);
      return;
    }
    if (mode === 'edit') {
      if (
        openedDirectForPlayerRef.current &&
        openedDirectForPlayerRef.current === selectedPlayerId
      ) {
        onBack();
        return;
      }
      openListMode();
      setNotice(null);
      return;
    }
    onBack();
  };

  const handleCreatePlayer = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (!newName.trim()) {
      setError(td('trainingErrEnterName'));
      focusFieldAndScroll(newNameInputRef.current);
      return;
    }
    if (!newImageFile) {
      setError(td('trainingErrUploadImage'));
      return;
    }

    setCreating(true);
    try {
      const created = await createTrainingPlayer({
        userId: user.id,
        name: newName,
        imageFile: newImageFile,
        bannerImageFile: newBannerFile,
        cardCategory: newCategory,
        rating: newRating,
        playerPosition: newPosition,
        bannerFit: newBanner.fit,
        bannerPosX: newBanner.posX,
        bannerPosY: newBanner.posY,
        bannerScale: newBanner.scale,
        attributes: TRAINING_ICON_OPTIONS.map((opt) => ({
          iconKey: opt.key,
          value: clampAttributeValue(newValues[opt.key]),
        })),
      });

      resetCreateForm();
      await loadPlayers(true);
      setSelectedPlayerId(null);
      setMode('list');
      setNotice(td('trainingNoticeAddedPlayer', { name: created.name }));
    } catch (err) {
      setError(toReadableTrainingError(err, td('trainingErrCreateFailed')));
    } finally {
      setCreating(false);
    }
  };

  const handleSaveSelectedPlayer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlayer) return;
    setError(null);
    setNotice(null);

    if (!editName.trim()) {
      setError(td('trainingErrEmptyName'));
      focusFieldAndScroll(editNameInputRef.current);
      return;
    }

    const previousImageUrl = selectedPlayer.image_url;
    const previousBannerUrl = selectedPlayer.banner_image_url ?? '';
    setSavingPlayer(true);
    try {
      const updated = await updateTrainingPlayer({
        userId: user.id,
        playerId: selectedPlayer.id,
        name: editName,
        imageFile: editImageFile,
        existingImageUrl: selectedPlayer.image_url,
        bannerImageFile: editBannerFile,
        existingBannerImageUrl: selectedPlayer.banner_image_url ?? null,
        removeBannerImage: removeEditBanner,
        cardCategory: editCategory,
        rating: editRating,
        playerPosition: editPosition,
        bannerFit: editBanner.fit,
        bannerPosX: editBanner.posX,
        bannerPosY: editBanner.posY,
        bannerScale: editBanner.scale,
      });

      const warnings: string[] = [];
      const currentUrls = [updated.image_url, updated.banner_image_url ?? ''];

      if (
        editImageFile &&
        previousImageUrl.trim() &&
        previousImageUrl.trim() !== updated.image_url.trim()
      ) {
        const w = await cleanupUnusedStorageImage(
          previousImageUrl,
          selectedPlayer.id,
          currentUrls
        );
        if (w) warnings.push(w);
      }

      if (
        previousBannerUrl.trim() &&
        previousBannerUrl.trim() !== (updated.banner_image_url ?? '').trim()
      ) {
        const w = await cleanupUnusedStorageImage(
          previousBannerUrl,
          selectedPlayer.id,
          currentUrls
        );
        if (w) warnings.push(w);
      }

      handlePickEditImage(null);
      handlePickEditBanner(null);
      setRemoveEditBanner(false);
      setEditName(updated.name);
      setEditCategory(normalizeCardCategory(updated.card_category));
      setEditRating(
        updated.rating !== null && updated.rating !== undefined
          ? String(updated.rating)
          : ''
      );
      setEditPosition(updated.player_position ?? '');
      setEditBanner({
        fit: normalizeBannerFit(updated.banner_fit),
        posX: clampBannerPosition(updated.banner_pos_x),
        posY: clampBannerPosition(updated.banner_pos_y),
        scale: clampBannerScale(updated.banner_scale),
      });
      await loadPlayers(true);
      setNotice(td('trainingNoticeUpdatedPlayer', { name: updated.name }));
      if (warnings.length > 0) {
        setError(warnings.join(' '));
      }
    } catch (err) {
      setError(toReadableTrainingError(err, td('trainingErrSaveFailed')));
    } finally {
      setSavingPlayer(false);
    }
  };

  const handleSaveDevelopmentValues = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlayer) return;
    setError(null);
    setNotice(null);
    setSavingValues(true);
    try {
      const numericValues = {} as Record<TrainingIconKey, number>;
      for (const opt of TRAINING_ICON_OPTIONS) {
        numericValues[opt.key] = clampAttributeValue(editValues[opt.key]);
      }
      await savePlayerDevelopmentValues({
        playerId: selectedPlayer.id,
        existingAttributes: selectedPlayer.attributes,
        values: numericValues,
      });
      await loadPlayers(true);
      setNotice(
        td('trainingNoticeSavedValuesFor', { name: selectedPlayer.name })
      );
    } catch (err) {
      setError(
        toReadableTrainingError(err, td('trainingErrSaveValuesFailed'))
      );
    } finally {
      setSavingValues(false);
    }
  };

  const handleDeleteSelectedPlayer = async () => {
    if (!selectedPlayer) return;
    setError(null);
    setNotice(null);
    setDeletingPlayer(true);
    try {
      const deletedId = selectedPlayer.id;
      const deletedName = selectedPlayer.name;
      const deletedImageUrl = selectedPlayer.image_url;
      const deletedBannerUrl = selectedPlayer.banner_image_url ?? '';
      await deleteTrainingPlayer(deletedId);

      const warnings: string[] = [];
      const cardWarn = await cleanupUnusedStorageImage(
        deletedImageUrl,
        deletedId
      );
      if (cardWarn) warnings.push(cardWarn);

      if (
        deletedBannerUrl.trim() &&
        deletedBannerUrl.trim() !== deletedImageUrl.trim()
      ) {
        const bannerWarn = await cleanupUnusedStorageImage(
          deletedBannerUrl,
          deletedId
        );
        if (bannerWarn) warnings.push(bannerWarn);
      }

      syncedPlayerIdRef.current = null;
      setSelectedPlayerId(null);
      setConfirmDeletePlayer(false);
      setMode('list');
      await loadPlayers(true);
      setNotice(td('trainingNoticeDeletedPlayer', { name: deletedName }));
      if (warnings.length > 0) {
        setError(warnings.join(' '));
      }
    } catch (err) {
      setError(toReadableTrainingError(err, td('trainingErrDeleteFailed')));
    } finally {
      setDeletingPlayer(false);
    }
  };

  const handleClearDemoPlayers = async () => {
    setError(null);
    setNotice(null);
    setClearingDemo(true);
    try {
      await deleteAllDemoTrainingPlayers();
      if (selectedPlayer?.is_demo) {
        setSelectedPlayerId(null);
        setMode('list');
      }
      setConfirmClearDemo(false);
      await loadPlayers(true);
      setNotice(td('trainingNoticeRemovedAllDemos'));
    } catch (err) {
      setError(toReadableTrainingError(err, td('trainingErrCleanupFailed')));
    } finally {
      setClearingDemo(false);
    }
  };

  const activeEditBannerUrl =
    editBannerPreview ??
    (removeEditBanner ? null : (selectedPlayer?.banner_image_url ?? null));

  const headerTitle =
    mode === 'create'
      ? td('trainingAddPlayerTitle')
      : mode === 'edit'
        ? td('trainingEditPlayerTitle')
        : td('trainingHeaderTitle');

  return (
    <div
      dir={dir}
      className="flex-1 flex flex-col bg-white md:rounded-2xl md:border md:border-black/[0.06] md:my-4 overflow-hidden"
    >
      {/* Header */}
      <div className="sticky top-[calc(3.5rem+env(safe-area-inset-top,0px))] md:top-0 z-10 bg-white/95 backdrop-blur-md border-b border-black/[0.06] px-3 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={handleHeaderBack}
          className="min-h-[40px] px-2 -ms-1 rounded-xl text-sm font-semibold text-[#111827] hover:bg-[#F3F4F6] inline-flex items-center gap-1"
        >
          <ChevronLeft className="w-5 h-5 rtl:rotate-180" />
          <span>{headerTitle}</span>
        </button>

        <div className="flex items-center gap-2">
          {mode === 'edit' && (
            <button
              type="button"
              onClick={() => {
                openListMode();
                setNotice(null);
              }}
              className="min-h-[38px] px-3 rounded-xl border border-black/[0.1] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] transition-colors"
            >
              All Players
            </button>
          )}
          {mode !== 'create' && (
            <button
              type="button"
              onClick={openCreateMode}
              className="min-h-[38px] px-3.5 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>{td('trainingNewPlayerBtn')}</span>
            </button>
          )}
        </div>
      </div>

      <div className="p-3.5 min-[360px]:p-4 sm:p-6 space-y-5">
        {error && (
          <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-[#B91C1C]">
            {error}
          </div>
        )}
        {notice && (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
            {notice}
          </div>
        )}

        {/* MODE: LIST (Normal Manage Players List with Search) */}
        {mode === 'list' && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-xs font-bold uppercase tracking-wider text-[#6B7280]">
                {td('trainingExistingPlayersTitle', { count: players.length })}
              </h2>

              {players.some((p) => p.is_demo) &&
                (!confirmClearDemo ? (
                  <button
                    type="button"
                    onClick={() => setConfirmClearDemo(true)}
                    className="text-xs font-semibold text-[#D90429] hover:underline"
                  >
                    {td('trainingRemoveAllDemoBtn')}
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleClearDemoPlayers()}
                      disabled={clearingDemo}
                      className="px-2.5 py-1 rounded-lg bg-[#D90429] text-white text-xs font-semibold disabled:opacity-60"
                    >
                      {clearingDemo
                        ? td('trainingRemovingShort')
                        : td('trainingConfirmRemoveDemosBtn')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearDemo(false)}
                      disabled={clearingDemo}
                      className="px-2.5 py-1 rounded-lg border border-black/[0.1] text-xs font-medium text-[#374151]"
                    >
                      {td('cancel')}
                    </button>
                  </div>
                ))}
            </div>

            {players.length > 0 && (
              <div className="relative">
                <Search className="w-4 h-4 text-[#9CA3AF] absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search players by name, category, or position..."
                  className="w-full min-h-[44px] ps-10 pe-9 rounded-xl border border-black/[0.1] bg-[#F8F9FA] focus:bg-white text-sm text-[#111827] focus:outline-none focus:border-[#D90429] transition-colors"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setSearchQuery('')}
                    className="absolute end-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg hover:bg-black/[0.06] flex items-center justify-center text-[#6B7280]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {loading ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {[0, 1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className="h-20 rounded-2xl bg-[#F3F4F6] animate-pulse"
                  />
                ))}
              </div>
            ) : players.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-black/[0.14] bg-[#F8F9FA]/60 py-12 px-4 text-center space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-white text-[#D90429] flex items-center justify-center mx-auto border border-black/[0.06]">
                  <User className="w-6 h-6" />
                </div>
                <p className="text-sm text-[#6B7280]">
                  {td('trainingNoPlayersFormEmpty')}
                </p>
                <button
                  type="button"
                  onClick={openCreateMode}
                  className="min-h-[42px] px-5 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-sm font-semibold inline-flex items-center gap-1.5 transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  <span>{td('trainingNewPlayerBtn')}</span>
                </button>
              </div>
            ) : filteredPlayers.length === 0 ? (
              <div className="rounded-2xl border border-black/[0.08] py-10 px-4 text-center space-y-2">
                <p className="text-sm font-semibold text-[#111827]">
                  No matching players found
                </p>
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="text-xs font-semibold text-[#D90429] hover:underline"
                >
                  Clear search
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {filteredPlayers.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => openEditMode(p.id)}
                    className="w-full rounded-2xl border border-black/[0.08] bg-white hover:bg-[#F8F9FA] p-2.5 flex items-center gap-3 text-start transition-colors"
                  >
                    <div className="relative w-12 aspect-[3/4] rounded-lg overflow-hidden bg-[#F3F4F6] shrink-0">
                      {p.image_url && !failedThumbIds[p.id] ? (
                        <img
                          src={p.image_url}
                          alt={p.name}
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setFailedThumbIds((prev) => ({
                              ...prev,
                              [p.id]: true,
                            }))
                          }
                          className="w-full h-full object-cover object-top"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[#9CA3AF]">
                          <User className="w-5 h-5" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5">
                        <p className="text-sm font-semibold text-[#111827] truncate">
                          {p.name}
                        </p>
                        {p.is_demo && (
                          <span className="px-1.5 py-0.5 rounded bg-black/75 text-white text-[9px] font-bold uppercase tracking-wider shrink-0">
                            {td('trainingDemoBadge')}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#6B7280] truncate">
                        {getCardCategoryLabel(p.card_category)}
                        {p.rating ? ` · ${p.rating}` : ''}
                        {p.player_position ? ` · ${p.player_position}` : ''}
                      </p>
                      {p.banner_image_url && (
                        <p className="text-[11px] font-medium text-emerald-700">
                          Custom banner set
                        </p>
                      )}
                    </div>
                    <span className="text-xs font-semibold text-[#D90429] shrink-0 pe-1">
                      Edit
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        {/* MODE: CREATE (EXCLUSIVELY the new-player creation form — zero existing players shown) */}
        {mode === 'create' && (
          <form onSubmit={handleCreatePlayer} className="space-y-4">
            {/* Section 1: Player Information */}
            <section className="rounded-2xl border border-black/[0.08] bg-white p-4 sm:p-5 space-y-4">
              <div className="border-b border-black/[0.06] pb-2.5">
                <h2 className="font-display text-sm font-bold text-[#111827]">
                  1. Player Information
                </h2>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="new-player-name"
                  className="block text-xs font-semibold text-[#374151]"
                >
                  {td('trainingPlayerNameLabel')}
                </label>
                <input
                  ref={newNameInputRef}
                  id="new-player-name"
                  type="text"
                  enterKeyHint="next"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) =>
                    handleSequentialFieldKeyDown(e, {
                      scopeEl: e.currentTarget.form,
                    })
                  }
                  placeholder={td('trainingPlayerNamePlaceholder')}
                  required
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white text-base sm:text-sm text-[#111827] focus:outline-none focus:border-[#D90429]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <label
                    htmlFor="new-player-category"
                    className="block text-xs font-semibold text-[#374151]"
                  >
                    Card Category
                  </label>
                  <select
                    id="new-player-category"
                    value={newCategory}
                    onChange={(e) =>
                      setNewCategory(e.target.value as TrainingCardCategory)
                    }
                    className="w-full min-h-[44px] px-3 rounded-xl border border-black/[0.12] bg-white text-base sm:text-sm text-[#111827] focus:outline-none focus:border-[#D90429]"
                  >
                    {TRAINING_CARD_CATEGORIES.map((cat) => (
                      <option key={cat.key} value={cat.key}>
                        {cat.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="new-player-rating"
                    className="block text-xs font-semibold text-[#374151]"
                  >
                    Rating (optional)
                  </label>
                  <input
                    id="new-player-rating"
                    type="number"
                    min={1}
                    max={150}
                    inputMode="numeric"
                    placeholder="e.g. 107"
                    value={newRating}
                    onChange={(e) => setNewRating(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white text-base sm:text-sm tabular-nums text-[#111827] focus:outline-none focus:border-[#D90429]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="new-player-position"
                    className="block text-xs font-semibold text-[#374151]"
                  >
                    Position (optional)
                  </label>
                  <input
                    id="new-player-position"
                    type="text"
                    maxLength={16}
                    placeholder="e.g. CF"
                    value={newPosition}
                    onChange={(e) => setNewPosition(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white text-base sm:text-sm uppercase text-[#111827] focus:outline-none focus:border-[#D90429]"
                  />
                </div>
              </div>
            </section>

            {/* Section 2: Player Card Image */}
            <section className="rounded-2xl border border-black/[0.08] bg-white p-4 sm:p-5 space-y-3.5">
              <div className="border-b border-black/[0.06] pb-2.5">
                <h2 className="font-display text-sm font-bold text-[#111827]">
                  2. Player Card Image
                </h2>
                <p className="text-[11px] text-[#6B7280] mt-0.5">
                  Shown only on the player card in the Player Training gallery.
                </p>
              </div>

              <div className="flex flex-wrap sm:flex-nowrap items-center gap-4">
                <div className="w-24 aspect-[3/4] rounded-none overflow-hidden bg-[#F8F9FA] border border-black/[0.08] shrink-0 flex items-center justify-center">
                  {newImagePreview ? (
                    <img
                      src={newImagePreview}
                      alt="Player Card Image"
                      className="w-full h-full object-cover object-top"
                    />
                  ) : (
                    <User className="w-7 h-7 text-[#9CA3AF]" />
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="min-h-[40px] px-4 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-xs font-semibold text-[#111827] inline-flex items-center gap-2 cursor-pointer transition-colors">
                    <ImagePlus className="w-4 h-4 text-[#D90429]" />
                    <span>
                      {newImageFile
                        ? td('trainingChangeImage')
                        : td('trainingUploadImage')}
                    </span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      className="sr-only"
                      onChange={(e) => {
                        handlePickNewImage(e.target.files?.[0] ?? null);
                        e.currentTarget.value = '';
                      }}
                    />
                  </label>
                  {newImageFile && (
                    <button
                      type="button"
                      onClick={() => handlePickNewImage(null)}
                      className="min-h-[40px] px-3 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-xs font-semibold text-[#B91C1C] inline-flex items-center gap-1 transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>{td('trainingClearSelected')}</span>
                    </button>
                  )}
                </div>
              </div>
            </section>

            {/* Section 3: Player Detail Banner */}
            <section className="rounded-2xl border border-black/[0.08] bg-white p-4 sm:p-5 space-y-3.5">
              <div className="border-b border-black/[0.06] pb-2.5">
                <h2 className="font-display text-sm font-bold text-[#111827]">
                  3. Player Detail Banner
                </h2>
                <p className="text-[11px] text-[#6B7280] mt-0.5">
                  Separate hero image shown at the top of the player&apos;s detail page.
                </p>
              </div>

              <TrainingBannerControls
                idPrefix="new-player"
                bannerImageUrl={newBannerPreview}
                hasPendingFile={Boolean(newBannerFile)}
                playerName={newName}
                values={newBanner}
                onChange={setNewBanner}
                onSelectFile={handlePickNewBanner}
                onRemoveBanner={() => {
                  handlePickNewBanner(null);
                  setNewBanner(createDefaultBannerValues());
                }}
              />
            </section>

            {/* Section 4: Player Development Information */}
            <section className="rounded-2xl border border-black/[0.08] bg-white p-4 sm:p-5 space-y-3.5">
              <div className="border-b border-black/[0.06] pb-2.5">
                <h2 className="font-display text-sm font-bold text-[#111827]">
                  4. Player Development Information
                </h2>
                <p className="text-[11px] text-[#6B7280] mt-0.5">
                  Set the 10 progression values shown on the player detail page.
                </p>
              </div>

              <div className="rounded-2xl border border-black/[0.08] divide-y divide-black/[0.06]">
                {TRAINING_ICON_OPTIONS.map((opt, idx) => {
                  const attrLabel = td(TRAINING_ATTR_LABEL_KEYS[opt.key]);
                  return (
                    <div
                      key={opt.key}
                      className="px-3 sm:px-3.5 py-2.5 flex items-center justify-between gap-2 sm:gap-3"
                    >
                      <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 text-[#111827]">
                        <TrainingAttributeIcon
                          iconKey={opt.key}
                          className="w-6 h-6 shrink-0"
                        />
                        <span className="text-xs font-medium text-[#6B7280] truncate">
                          {attrLabel}
                        </span>
                      </div>

                      <input
                        type="number"
                        min={0}
                        max={99}
                        inputMode="numeric"
                        enterKeyHint={
                          idx === TRAINING_ICON_OPTIONS.length - 1 ? 'done' : 'next'
                        }
                        value={newValues[opt.key]}
                        onChange={(e) =>
                          setNewValues((prev) => ({
                            ...prev,
                            [opt.key]: e.target.value,
                          }))
                        }
                        onKeyDown={(e) =>
                          handleSequentialFieldKeyDown(e, {
                            scopeEl: e.currentTarget.form,
                          })
                        }
                        aria-label={td('trainingAttrValueAria', {
                          label: attrLabel,
                        })}
                        className="w-20 min-h-[40px] px-2.5 rounded-xl border border-black/[0.12] bg-white text-center font-display font-bold text-base tabular-nums text-[#111827] shrink-0 focus:outline-none focus:border-[#D90429]"
                      />
                    </div>
                  );
                })}
              </div>
            </section>

            <button
              type="submit"
              disabled={creating}
              className="w-full min-h-[46px] rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
            >
              {creating && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>
                {creating
                  ? td('trainingCreatingPlayer')
                  : td('trainingCreatePlayer')}
              </span>
            </button>
          </form>
        )}

        {/* MODE: EDIT */}
        {mode === 'edit' && (
          loading && !selectedPlayer ? (
            <div className="space-y-4">
              <div className="h-64 rounded-2xl bg-[#F3F4F6] animate-pulse" />
              <div className="h-48 rounded-2xl bg-[#F3F4F6] animate-pulse" />
            </div>
          ) : !selectedPlayer ? (
            <div className="rounded-2xl border border-black/[0.08] py-12 px-4 text-center space-y-3">
              <p className="text-sm text-[#6B7280]">Player not found.</p>
              <button
                type="button"
                onClick={openListMode}
                className="min-h-[40px] px-4 rounded-xl bg-[#D90429] text-white text-xs font-semibold"
              >
                Back to Manage Players
              </button>
            </div>
          ) : (
            <div className="space-y-6">
              {/* Edit Player Info */}
              <form
                onSubmit={handleSaveSelectedPlayer}
                className="rounded-2xl border border-black/[0.08] bg-white p-4 sm:p-5 space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <h2 className="font-display text-base font-bold text-[#111827]">
                      {td('trainingEditPlayerTitle')}
                    </h2>
                    {selectedPlayer.is_demo && (
                      <span className="px-2 py-0.5 rounded-md bg-red-50 text-[#D90429] text-[10px] font-bold uppercase tracking-wider">
                        {td('trainingTemporaryDemoBadge')}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectPlayerDetail(selectedPlayer.id)}
                    className="text-xs font-semibold text-[#D90429] hover:underline"
                  >
                    {td('trainingViewPlayerPage')}
                  </button>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="edit-player-name"
                    className="block text-xs font-semibold text-[#374151]"
                  >
                    {td('trainingPlayerNameLabel')}
                  </label>
                  <input
                    ref={editNameInputRef}
                    id="edit-player-name"
                    type="text"
                    enterKeyHint="done"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white text-base sm:text-sm text-[#111827] focus:outline-none focus:border-[#D90429]"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="edit-player-category"
                      className="block text-xs font-semibold text-[#374151]"
                    >
                      Card Category
                    </label>
                    <select
                      id="edit-player-category"
                      value={editCategory}
                      onChange={(e) =>
                        setEditCategory(e.target.value as TrainingCardCategory)
                      }
                      className="w-full min-h-[44px] px-3 rounded-xl border border-black/[0.12] bg-white text-base sm:text-sm text-[#111827] focus:outline-none focus:border-[#D90429]"
                    >
                      {TRAINING_CARD_CATEGORIES.map((cat) => (
                        <option key={cat.key} value={cat.key}>
                          {cat.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="edit-player-rating"
                      className="block text-xs font-semibold text-[#374151]"
                    >
                      Rating (optional)
                    </label>
                    <input
                      id="edit-player-rating"
                      type="number"
                      min={1}
                      max={150}
                      inputMode="numeric"
                      placeholder="e.g. 107"
                      value={editRating}
                      onChange={(e) => setEditRating(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white text-base sm:text-sm tabular-nums text-[#111827] focus:outline-none focus:border-[#D90429]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="edit-player-position"
                      className="block text-xs font-semibold text-[#374151]"
                    >
                      Position (optional)
                    </label>
                    <input
                      id="edit-player-position"
                      type="text"
                      maxLength={16}
                      placeholder="e.g. CF"
                      value={editPosition}
                      onChange={(e) => setEditPosition(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-black/[0.12] bg-white text-base sm:text-sm uppercase text-[#111827] focus:outline-none focus:border-[#D90429]"
                    />
                  </div>
                </div>

                {/* A. Player Card Image (Gallery Only) */}
                <div className="rounded-2xl border border-black/[0.08] bg-[#F8F9FA]/50 p-3.5 sm:p-4 space-y-2.5">
                  <div>
                    <span className="block text-xs font-semibold text-[#111827]">
                      Player Card Image
                    </span>
                    <span className="block text-[11px] text-[#6B7280]">
                      Used only for the player&apos;s card in the Player Training gallery.
                    </span>
                  </div>
                  <div className="flex flex-wrap sm:flex-nowrap items-center gap-4">
                    <div className="w-24 aspect-[3/4] rounded-none overflow-hidden bg-white border border-black/[0.08] shrink-0 flex items-center justify-center">
                      {(editImagePreview || selectedPlayer.image_url) &&
                      !editImgPreviewFailed ? (
                        <img
                          src={editImagePreview || selectedPlayer.image_url}
                          alt={selectedPlayer.name}
                          referrerPolicy="no-referrer"
                          onError={() => setEditImgPreviewFailed(true)}
                          className="w-full h-full object-cover object-top"
                        />
                      ) : (
                        <User className="w-7 h-7 text-[#9CA3AF]" />
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="min-h-[44px] px-4 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F3F4F6] text-sm font-semibold text-[#111827] inline-flex items-center gap-2 cursor-pointer">
                        <ImagePlus className="w-4 h-4 text-[#D90429]" />
                        <span>
                          {editImageFile
                            ? td('trainingSelectedNewImage')
                            : td('trainingReplaceImage')}
                        </span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp,image/gif"
                          className="sr-only"
                          onChange={(e) => {
                            handlePickEditImage(e.target.files?.[0] ?? null);
                            e.currentTarget.value = '';
                          }}
                        />
                      </label>
                      {editImageFile && (
                        <button
                          type="button"
                          onClick={() => handlePickEditImage(null)}
                          className="min-h-[44px] px-3 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-xs font-semibold text-[#B91C1C] inline-flex items-center gap-1"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>{td('trainingCancelNewImage')}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* B. Independent Banner Image Upload & Editor */}
                <TrainingBannerControls
                  idPrefix="edit-player"
                  bannerImageUrl={activeEditBannerUrl}
                  hasPendingFile={Boolean(editBannerFile)}
                  hasSavedBanner={Boolean(selectedPlayer.banner_image_url)}
                  markedForRemoval={removeEditBanner}
                  playerName={editName || selectedPlayer.name}
                  values={editBanner}
                  onChange={setEditBanner}
                  onSelectFile={handlePickEditBanner}
                  onRemoveBanner={() => {
                    if (editBannerFile) {
                      handlePickEditBanner(null);
                    } else if (selectedPlayer.banner_image_url) {
                      setRemoveEditBanner(true);
                    }
                  }}
                  onUndoRemoveBanner={() => setRemoveEditBanner(false)}
                />

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="submit"
                    disabled={savingPlayer}
                    className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                  >
                    {savingPlayer && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>
                      {savingPlayer
                        ? td('trainingSaving')
                        : td('trainingSavePlayer')}
                    </span>
                  </button>

                  {!confirmDeletePlayer ? (
                    <button
                      type="button"
                      onClick={() => setConfirmDeletePlayer(true)}
                      className="min-h-[44px] px-4 rounded-xl border border-red-200 text-[#D90429] hover:bg-red-50 text-sm font-semibold inline-flex items-center gap-1.5"
                    >
                      <Trash2 className="w-4 h-4" />
                      <span>{td('trainingDeletePlayer')}</span>
                    </button>
                  ) : (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleDeleteSelectedPlayer()}
                        disabled={deletingPlayer}
                        className="min-h-[44px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
                      >
                        {deletingPlayer && (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        )}
                        <span>{td('trainingConfirmDelete')}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeletePlayer(false)}
                        disabled={deletingPlayer}
                        className="min-h-[44px] px-3.5 rounded-xl border border-black/[0.1] text-sm font-medium text-[#374151] hover:bg-[#F3F4F6]"
                      >
                        {td('cancel')}
                      </button>
                    </div>
                  )}
                </div>
              </form>

              {/* Edit Fixed 10 Development Values */}
              <form
                onSubmit={handleSaveDevelopmentValues}
                className="rounded-2xl border border-black/[0.08] bg-white p-4 sm:p-5 space-y-4"
              >
                <div>
                  <h2 className="font-display text-base font-bold text-[#111827]">
                    {td('trainingDevValuesCardTitle')}
                  </h2>
                  <p className="text-xs text-[#6B7280] mt-0.5">
                    {td('trainingDevValuesFixedHint')}
                  </p>
                </div>

                <div className="rounded-2xl border border-black/[0.08] divide-y divide-black/[0.06]">
                  {TRAINING_ICON_OPTIONS.map((opt, idx) => {
                    const attrLabel = td(TRAINING_ATTR_LABEL_KEYS[opt.key]);
                    return (
                      <div
                        key={opt.key}
                        className="px-3 sm:px-3.5 py-2.5 flex items-center justify-between gap-2 sm:gap-3"
                      >
                        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 text-[#111827]">
                          <TrainingAttributeIcon
                            iconKey={opt.key}
                            className="w-6 h-6 shrink-0"
                          />
                          <span className="text-xs font-medium text-[#6B7280] truncate">
                            {attrLabel}
                          </span>
                        </div>

                        <input
                          type="number"
                          min={0}
                          max={99}
                          inputMode="numeric"
                          enterKeyHint={
                            idx === TRAINING_ICON_OPTIONS.length - 1
                              ? 'done'
                              : 'next'
                          }
                          value={editValues[opt.key]}
                          onChange={(e) =>
                            setEditValues((prev) => ({
                              ...prev,
                              [opt.key]: e.target.value,
                            }))
                          }
                          onKeyDown={(e) =>
                            handleSequentialFieldKeyDown(e, {
                              scopeEl: e.currentTarget.form,
                            })
                          }
                          aria-label={td('trainingAttrValueAria', {
                            label: attrLabel,
                          })}
                          className="w-20 min-h-[40px] px-2.5 rounded-xl border border-black/[0.12] bg-white text-center font-display font-bold text-base tabular-nums text-[#111827] shrink-0 focus:outline-none focus:border-[#D90429]"
                        />
                      </div>
                    );
                  })}
                </div>

                <button
                  type="submit"
                  disabled={savingValues}
                  className="w-full min-h-[46px] rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                >
                  {savingValues ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  <span>
                    {savingValues
                      ? td('trainingSavingValues')
                      : td('trainingSaveValuesBtn')}
                  </span>
                </button>
              </form>
            </div>
          )
        )}
      </div>
    </div>
  );
}
