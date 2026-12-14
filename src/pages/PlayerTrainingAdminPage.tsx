import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ImagePlus,
  Loader2,
  Plus,
  Save,
  ShieldAlert,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { TrainingAttributeIcon } from '../components/TrainingAttributeIcon';
import { useAuth } from '../context/AuthContext';
import { useDashboardI18n } from '../context/LanguageContext';
import type { DashboardMessageKey } from '../i18n/dashboard';
import {
  focusFieldAndScroll,
  handleSequentialFieldKeyDown,
} from '../lib/mobileFormNavigation';
import {
  createTrainingPlayer,
  deleteAllDemoTrainingPlayers,
  deleteTrainingPlayer,
  getTrainingPlayersWithAttributes,
  savePlayerDevelopmentValues,
  subscribeToTrainingUpdates,
  toReadableTrainingError,
  TRAINING_ICON_OPTIONS,
  updateTrainingPlayer,
} from '../services/playerTraining';
import { removeTrainingPlayerImageByUrl } from '../services/storage';
import type {
  TrainingIconKey,
  TrainingPlayerAttribute,
  TrainingPlayerWithAttributes,
} from '../types/database';

interface PlayerTrainingAdminPageProps {
  initialPlayerId?: string | null;
  onBack: () => void;
  onSelectPlayerDetail: (playerId: string) => void;
}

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

export function PlayerTrainingAdminPage({
  initialPlayerId = null,
  onBack,
  onSelectPlayerDetail,
}: PlayerTrainingAdminPageProps) {
  const { user, isAdmin, isTrainingStaff } = useAuth();
  const { dir, td } = useDashboardI18n(isAdmin ? 'admin' : 'employee');

  const [players, setPlayers] = useState<TrainingPlayerWithAttributes[]>([]);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<'create' | 'edit'>(
    initialPlayerId ? 'edit' : 'create'
  );
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(
    initialPlayerId
  );

  // Shared Feedback
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create Form State (all 10 permanent icons)
  const [newName, setNewName] = useState('');
  const [newImageFile, setNewImageFile] = useState<File | null>(null);
  const [newImagePreview, setNewImagePreview] = useState<string | null>(null);
  const [newValues, setNewValues] = useState<DevelopmentValueRecord>({
    ...DEFAULT_CREATE_VALUES,
  });
  const [creating, setCreating] = useState(false);

  // Edit Form State
  const [editName, setEditName] = useState('');
  const [editImageFile, setEditImageFile] = useState<File | null>(null);
  const [editImagePreview, setEditImagePreview] = useState<string | null>(null);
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

  const loadPlayers = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const list = await getTrainingPlayersWithAttributes();
      setPlayers(list);
      setFailedThumbIds({});
    } catch (err) {
      setError(
        toReadableTrainingError(err, td('trainingErrUnableLoad'))
      );
    } finally {
      setLoading(false);
    }
  }, [td]);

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
      void loadPlayers(true);
    });
  }, [isTrainingStaff, loadPlayers]);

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
      setEditValues(buildValueRecordFromAttributes(selectedPlayer.attributes));
      setConfirmDeletePlayer(false);
      setEditImgPreviewFailed(false);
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
      if (editImagePreview) URL.revokeObjectURL(editImagePreview);
    };
  }, [editImagePreview]);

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

  const handlePickEditImage = (file: File | null) => {
    if (editImagePreview) URL.revokeObjectURL(editImagePreview);
    setEditImageFile(file);
    setEditImagePreview(file ? URL.createObjectURL(file) : null);
    setEditImgPreviewFailed(false);
  };

  const cleanupUnusedPlayerImage = async (
    imageUrl: string,
    excludePlayerId: string
  ): Promise<string | null> => {
    const cleanUrl = imageUrl.trim();
    if (!cleanUrl) return null;
    const stillReferenced = players.some(
      (p) => p.id !== excludePlayerId && p.image_url.trim() === cleanUrl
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
        attributes: TRAINING_ICON_OPTIONS.map((opt) => ({
          iconKey: opt.key,
          value: clampAttributeValue(newValues[opt.key]),
        })),
      });
      await loadPlayers(true);
      setNewName('');
      handlePickNewImage(null);
      setNewValues({ ...DEFAULT_CREATE_VALUES });
      syncedPlayerIdRef.current = null;
      setSelectedPlayerId(created.id);
      setMode('edit');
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
    setSavingPlayer(true);
    try {
      const updated = await updateTrainingPlayer({
        userId: user.id,
        playerId: selectedPlayer.id,
        name: editName,
        imageFile: editImageFile,
        existingImageUrl: selectedPlayer.image_url,
      });

      let storageWarning: string | null = null;
      if (
        editImageFile &&
        previousImageUrl.trim() &&
        previousImageUrl.trim() !== updated.image_url.trim()
      ) {
        storageWarning = await cleanupUnusedPlayerImage(
          previousImageUrl,
          selectedPlayer.id
        );
      }

      handlePickEditImage(null);
      setEditName(updated.name);
      await loadPlayers(true);
      setNotice(td('trainingNoticeUpdatedPlayer', { name: updated.name }));
      if (storageWarning) {
        setError(storageWarning);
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
      await deleteTrainingPlayer(deletedId);
      const storageWarning = await cleanupUnusedPlayerImage(
        deletedImageUrl,
        deletedId
      );
      syncedPlayerIdRef.current = null;
      setSelectedPlayerId(null);
      setMode('create');
      setConfirmDeletePlayer(false);
      await loadPlayers(true);
      setNotice(td('trainingNoticeDeletedPlayer', { name: deletedName }));
      if (storageWarning) {
        setError(storageWarning);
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
        setMode('create');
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

  return (
    <div
      dir={dir}
      className="flex-1 flex flex-col bg-white md:rounded-2xl md:border md:border-black/[0.06] md:my-4 overflow-hidden"
    >
      {/* Header */}
      <div className="sticky top-[calc(3.5rem+env(safe-area-inset-top,0px))] md:top-0 z-10 bg-white/95 backdrop-blur-md border-b border-black/[0.06] px-3 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[40px] px-2 -ms-1 rounded-xl text-sm font-semibold text-[#111827] hover:bg-[#F3F4F6] inline-flex items-center gap-1"
        >
          <ChevronLeft className="w-5 h-5 rtl:rotate-180" />
          <span>{td('trainingHeaderTitle')}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setMode('create');
            setSelectedPlayerId(null);
            setError(null);
            setNotice(null);
          }}
          className="min-h-[38px] px-3.5 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
        >
          <Plus className="w-4 h-4" />
          <span>{td('trainingNewPlayerBtn')}</span>
        </button>
      </div>

      <div className="p-3.5 min-[360px]:p-4 sm:p-6 space-y-6">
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

        {/* Existing Players Strip */}
        <section className="space-y-2.5">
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

          {loading ? (
            <div className="flex gap-3 overflow-x-auto pb-1">
              {[0, 1, 2].map((i) => (
                <div
                  key={i}
                  className="w-24 h-28 rounded-2xl bg-[#F3F4F6] animate-pulse shrink-0"
                />
              ))}
            </div>
          ) : players.length === 0 ? (
            <p className="text-sm text-[#6B7280]">
              {td('trainingNoPlayersFormEmpty')}
            </p>
          ) : (
            <div className="flex gap-2.5 overflow-x-auto pb-1">
              {players.map((p) => {
                const isSelected = mode === 'edit' && selectedPlayerId === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setSelectedPlayerId(p.id);
                      setMode('edit');
                      handlePickEditImage(null);
                      setError(null);
                      setNotice(null);
                    }}
                    className={`relative w-24 shrink-0 rounded-2xl p-1.5 border text-start transition-colors ${
                      isSelected
                        ? 'border-[#D90429] bg-red-50/40'
                        : 'border-black/[0.08] bg-white hover:bg-[#F8F9FA]'
                    }`}
                  >
                    {p.is_demo && (
                      <span className="absolute top-2.5 end-2.5 z-10 px-1.5 py-0.5 rounded bg-black/75 text-white text-[9px] font-bold uppercase tracking-wider">
                        {td('trainingDemoBadge')}
                      </span>
                    )}
                    <div className="w-full aspect-[3/4] rounded-xl overflow-hidden bg-[#F3F4F6]">
                      {p.image_url && !failedThumbIds[p.id] ? (
                        <img
                          src={p.image_url}
                          alt={p.name}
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
                          <User className="w-6 h-6" />
                        </div>
                      )}
                    </div>
                    <p className="mt-1.5 px-0.5 text-xs font-semibold text-[#111827] truncate text-center">
                      {p.name}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Form: Create New Player OR Edit Selected Player */}
        {mode === 'create' || !selectedPlayer ? (
          <form
            onSubmit={handleCreatePlayer}
            className="rounded-2xl border border-black/[0.08] bg-white p-4 sm:p-5 space-y-5"
          >
            <h2 className="font-display text-base font-bold text-[#111827]">
              {td('trainingAddPlayerTitle')}
            </h2>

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

            <div className="space-y-2">
              <span className="block text-xs font-semibold text-[#374151]">
                {td('trainingPlayerImageLabel')}
              </span>
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-4">
                <div className="w-24 aspect-[3/4] rounded-2xl overflow-hidden bg-[#F8F9FA] border border-black/[0.08] shrink-0 flex items-center justify-center">
                  {newImagePreview ? (
                    <img
                      src={newImagePreview}
                      alt={td('trainingPlayerImageLabel')}
                      className="w-full h-full object-cover object-top"
                    />
                  ) : (
                    <User className="w-7 h-7 text-[#9CA3AF]" />
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="min-h-[44px] px-4 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F8F9FA] text-sm font-semibold text-[#111827] inline-flex items-center gap-2 cursor-pointer">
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
                      onChange={(e) =>
                        handlePickNewImage(e.target.files?.[0] ?? null)
                      }
                    />
                  </label>
                  {newImageFile && (
                    <button
                      type="button"
                      onClick={() => handlePickNewImage(null)}
                      className="min-h-[44px] px-3 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-xs font-semibold text-[#B91C1C] inline-flex items-center gap-1"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>{td('trainingClearSelected')}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Fixed 10 Development Values */}
            <div className="space-y-2.5 pt-1">
              <span className="block text-xs font-semibold text-[#374151]">
                {td('trainingDevValuesTitle')}
              </span>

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
            </div>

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

              <div className="space-y-2">
                <span className="block text-xs font-semibold text-[#374151]">
                  {td('trainingPlayerImageLabel')}
                </span>
                <div className="flex flex-wrap sm:flex-nowrap items-center gap-4">
                  <div className="w-24 aspect-[3/4] rounded-2xl overflow-hidden bg-[#F8F9FA] border border-black/[0.08] shrink-0 flex items-center justify-center">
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
                    <label className="min-h-[44px] px-4 rounded-xl border border-black/[0.12] bg-white hover:bg-[#F8F9FA] text-sm font-semibold text-[#111827] inline-flex items-center gap-2 cursor-pointer">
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
                        onChange={(e) =>
                          handlePickEditImage(e.target.files?.[0] ?? null)
                        }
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

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="submit"
                  disabled={savingPlayer}
                  className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#D90429] hover:bg-[#B80322] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                >
                  {savingPlayer && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>
                    {savingPlayer ? td('trainingSaving') : td('trainingSavePlayer')}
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
                          idx === TRAINING_ICON_OPTIONS.length - 1 ? 'done' : 'next'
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
        )}
      </div>
    </div>
  );
}
