import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Download,
  ExternalLink,
  FileText,
  Film,
  FolderOpen,
  Grid2x2,
  Image as ImageIcon,
  Link2,
  List,
  Mic,
  Search,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { classifyAttachmentCategory, formatFileSize } from '../../lib/messagingLogic';
import type { MediaCategoryFilter, MediaLibraryAttachment, MediaLibraryLink } from '../../lib/types';
import { VoicePlayer } from '../../components/chat/VoicePlayer';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { EmptyState, ErrorState, LoadingState } from '../../components/ui/StateViews';
import { cn } from '../../lib/utils';

const CATEGORIES: Array<{ id: MediaCategoryFilter; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'all', label: 'All', icon: FolderOpen },
  { id: 'photos', label: 'Photos', icon: ImageIcon },
  { id: 'videos', label: 'Videos', icon: Film },
  { id: 'documents', label: 'Documents', icon: FileText },
  { id: 'voice', label: 'Voice', icon: Mic },
  { id: 'links', label: 'Links', icon: Link2 },
];

export default function MediaLibraryPage() {
  const [category, setCategory] = React.useState<MediaCategoryFilter>('all');
  const [search, setSearch] = React.useState('');
  const [conversationFilter, setConversationFilter] = React.useState<string>('all');
  const [viewMode, setViewMode] = React.useState<'grid' | 'list'>('grid');
  const [previewItem, setPreviewItem] = React.useState<MediaLibraryAttachment | null>(null);

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['media-library'],
    queryFn: () =>
      apiFetch<{ items: MediaLibraryAttachment[]; links: MediaLibraryLink[] }>('/api/media-library'),
  });

  const allItems = data?.items || [];
  const allLinks = data?.links || [];

  const conversationsList = React.useMemo(() => {
    const map = new Map<string, { id: string; name: string }>();
    for (const item of allItems) {
      if (!map.has(item.conversation_id)) {
        map.set(item.conversation_id, { id: item.conversation_id, name: item.conversation_name });
      }
    }
    for (const link of allLinks) {
      if (!map.has(link.conversation_id)) {
        map.set(link.conversation_id, { id: link.conversation_id, name: link.conversation_name });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [allItems, allLinks]);

  const counts = React.useMemo(() => {
    let photos = 0;
    let videos = 0;
    let documents = 0;
    let voice = 0;
    for (const item of allItems) {
      const cat = classifyAttachmentCategory(item.mime_type);
      if (cat === 'photos') photos += 1;
      else if (cat === 'videos') videos += 1;
      else if (cat === 'voice') voice += 1;
      else documents += 1;
    }
    const links = allLinks.reduce((acc, entry) => acc + entry.urls.length, 0);
    return {
      all: allItems.length + links,
      photos,
      videos,
      documents,
      voice,
      links,
    };
  }, [allItems, allLinks]);

  const query = search.trim().toLowerCase();

  const filteredAttachments = React.useMemo(() => {
    if (category === 'links') return [];
    return allItems.filter((item) => {
      if (conversationFilter !== 'all' && item.conversation_id !== conversationFilter) return false;
      if (category !== 'all' && classifyAttachmentCategory(item.mime_type) !== category) return false;
      if (query) {
        const match =
          item.file_name.toLowerCase().includes(query) ||
          item.sender_name.toLowerCase().includes(query) ||
          item.conversation_name.toLowerCase().includes(query);
        if (!match) return false;
      }
      return true;
    });
  }, [allItems, category, conversationFilter, query]);

  const filteredLinks = React.useMemo(() => {
    if (category !== 'all' && category !== 'links') return [];
    return allLinks.filter((entry) => {
      if (conversationFilter !== 'all' && entry.conversation_id !== conversationFilter) return false;
      if (query) {
        const match =
          entry.urls.some((u) => u.toLowerCase().includes(query)) ||
          entry.content.toLowerCase().includes(query) ||
          entry.sender_name.toLowerCase().includes(query) ||
          entry.conversation_name.toLowerCase().includes(query);
        if (!match) return false;
      }
      return true;
    });
  }, [allLinks, category, conversationFilter, query]);

  const isEmpty = filteredAttachments.length === 0 && filteredLinks.length === 0;

  return (
    <div className="h-full overflow-y-auto bg-[#F6F6FA] dark:bg-[#09090D]">
      <header className="sticky top-0 z-10 bg-[#FAFAFD]/90 dark:bg-[#0D0D13]/90 backdrop-blur-md border-b border-[#11111B]/10 dark:border-white/[0.08]">
        <div className="max-w-6xl mx-auto px-4 sm:px-8 py-4 space-y-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#11111B] dark:text-[#F5F5FA]">
                  Media Library
                </h1>
                <span className="font-mono text-[11px] tabular-nums text-[#7C3AED] dark:text-[#C4B5FD]">
                  {counts.all} shared items
                </span>
              </div>
              <p className="text-xs sm:text-sm text-[#52526B] dark:text-[#A1A1B5] mt-0.5">
                Photos, videos, voice notes, documents, and links shared across your private conversations. View-once media is excluded.
              </p>
            </div>

            <div className="flex items-center gap-2 self-start sm:self-auto">
              <div className="inline-flex items-center p-1 rounded-xl bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  aria-label="Grid view"
                  className={cn(
                    'h-7 w-7 rounded-lg flex items-center justify-center cursor-pointer transition-colors',
                    viewMode === 'grid'
                      ? 'bg-white dark:bg-[#1D1D28] text-[#7C3AED] dark:text-[#C4B5FD] shadow-xs'
                      : 'text-[#71718A] dark:text-[#717184] hover:text-[#11111B] dark:hover:text-[#F5F5FA]'
                  )}
                >
                  <Grid2x2 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  aria-label="List view"
                  className={cn(
                    'h-7 w-7 rounded-lg flex items-center justify-center cursor-pointer transition-colors',
                    viewMode === 'list'
                      ? 'bg-white dark:bg-[#1D1D28] text-[#7C3AED] dark:text-[#C4B5FD] shadow-xs'
                      : 'text-[#71718A] dark:text-[#717184] hover:text-[#11111B] dark:hover:text-[#F5F5FA]'
                  )}
                >
                  <List className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex items-center gap-1 overflow-x-auto pb-1 lg:pb-0">
              {CATEGORIES.map((cat) => {
                const Icon = cat.icon;
                const active = category === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setCategory(cat.id)}
                    className={cn(
                      'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors border',
                      active
                        ? 'bg-[#7C3AED]/12 dark:bg-[#8B5CF6]/18 text-[#7C3AED] dark:text-[#C4B5FD] border-[#7C3AED]/25 dark:border-[#8B5CF6]/35'
                        : 'border-transparent text-[#52526B] dark:text-[#A1A1B5] hover:bg-[#E8E6F3] dark:hover:bg-[#1D1D28]'
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{cat.label}</span>
                    <span className="font-mono text-[10px] tabular-nums opacity-75">{counts[cat.id]}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <select
                value={conversationFilter}
                onChange={(e) => setConversationFilter(e.target.value)}
                aria-label="Filter by conversation"
                className="h-9 px-3 rounded-xl text-xs bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] text-[#11111B] dark:text-[#F5F5FA] focus:outline-none focus:border-[#8B5CF6]"
              >
                <option value="all">All conversations</option>
                {conversationsList.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>

              <div className="relative sm:w-64">
                <Search className="h-3.5 w-3.5 text-[#71718A] dark:text-[#717184] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search files, links, senders..."
                  aria-label="Search media library"
                  className="w-full h-9 pl-8.5 pr-3 rounded-xl text-xs bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] text-[#11111B] dark:text-[#F5F5FA] placeholder:text-[#71718A] dark:placeholder:text-[#717184] focus:outline-none focus:border-[#8B5CF6]"
                />
              </div>
            </div>
          </div>
        </div>
      </header>

      <div className="max-w-6xl mx-auto p-4 sm:p-8 space-y-6">
        {isLoading && <LoadingState label="Indexing shared media..." />}
        {isError && <ErrorState onRetry={() => void refetch()} />}

        {!isLoading && !isError && isEmpty && (
          <div className="rounded-2xl bg-white dark:bg-[#101016] border border-[#11111B]/10 dark:border-white/[0.08]">
            <EmptyState
              icon={<FolderOpen className="h-5 w-5 text-[#7C3AED] dark:text-[#C4B5FD]" />}
              title="No matching shared items"
              description="Files, voice notes, photos, and links sent in your chats appear here automatically."
              action={
                <Link to="/app/chats">
                  <Button size="sm">Open conversations</Button>
                </Link>
              }
            />
          </div>
        )}

        {!isLoading && !isError && filteredAttachments.length > 0 && (
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[#71718A] dark:text-[#717184]">
                Shared Files & Media ({filteredAttachments.length})
              </h2>
            </div>

            {viewMode === 'grid' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredAttachments.map((item) => {
                  const cat = classifyAttachmentCategory(item.mime_type);
                  const threadLink =
                    item.conversation_type === 'group'
                      ? `/app/groups/${item.conversation_id}`
                      : `/app/chats/${item.conversation_id}`;

                  return (
                    <article
                      key={item.id}
                      className="rounded-2xl bg-white dark:bg-[#101016] border border-[#11111B]/10 dark:border-white/[0.08] overflow-hidden flex flex-col hover:border-[#8B5CF6]/40 transition-colors"
                    >
                      {cat === 'photos' && (
                        <button
                          type="button"
                          onClick={() => setPreviewItem(item)}
                          className="relative aspect-video bg-[#F0EFF7] dark:bg-[#15151E] overflow-hidden cursor-pointer group"
                        >
                          <img
                            src={item.url}
                            alt={item.file_name}
                            className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                          />
                        </button>
                      )}

                      {cat === 'videos' && (
                        <div className="relative aspect-video bg-black overflow-hidden">
                          <video src={item.url} controls preload="metadata" className="w-full h-full object-contain" />
                        </div>
                      )}

                      {cat === 'voice' && (
                        <div className="p-4 bg-[#F0EFF7] dark:bg-[#15151E] border-b border-[#11111B]/10 dark:border-white/[0.08]">
                          <VoicePlayer
                            url={item.url}
                            durationSeconds={item.duration_seconds}
                            waveform={item.waveform}
                            fileName={item.file_name}
                            isOwn={false}
                          />
                        </div>
                      )}

                      {cat === 'documents' && (
                        <div className="p-5 bg-[#F0EFF7] dark:bg-[#15151E] border-b border-[#11111B]/10 dark:border-white/[0.08] flex items-center gap-3">
                          <div className="h-10 w-10 rounded-xl bg-[#7C3AED]/12 dark:bg-[#8B5CF6]/18 text-[#7C3AED] dark:text-[#C4B5FD] flex items-center justify-center shrink-0">
                            <FileText className="h-5 w-5" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[#11111B] dark:text-[#F5F5FA] truncate">{item.file_name}</p>
                            <p className="font-mono text-[11px] text-[#71718A] dark:text-[#717184] tabular-nums">
                              {formatFileSize(item.file_size)}
                            </p>
                          </div>
                        </div>
                      )}

                      <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#11111B] dark:text-[#F5F5FA] truncate" title={item.file_name}>
                            {item.file_name}
                          </p>
                          <p className="text-[11px] text-[#52526B] dark:text-[#A1A1B5] truncate mt-0.5">
                            {item.sender_name} in <span className="font-medium text-[#7C3AED] dark:text-[#C4B5FD]">{item.conversation_name}</span>
                          </p>
                          <p className="font-mono text-[10.5px] text-[#71718A] dark:text-[#717184] tabular-nums mt-0.5">
                            {formatFileSize(item.file_size)} · {new Date(item.created_at).toLocaleDateString()}
                          </p>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#11111B]/10 dark:border-white/[0.06]">
                          <Link
                            to={threadLink}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#7C3AED] dark:text-[#C4B5FD] hover:underline"
                          >
                            <ExternalLink className="h-3 w-3" />
                            Jump to thread
                          </Link>
                          <a
                            href={item.url}
                            download={item.file_name}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#52526B] dark:text-[#A1A1B5] hover:text-[#11111B] dark:hover:text-[#F5F5FA]"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Download
                          </a>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-2xl bg-white dark:bg-[#101016] border border-[#11111B]/10 dark:border-white/[0.08] overflow-hidden divide-y divide-[#11111B]/10 dark:divide-white/[0.06]">
                {filteredAttachments.map((item) => {
                  const cat = classifyAttachmentCategory(item.mime_type);
                  const threadLink =
                    item.conversation_type === 'group'
                      ? `/app/groups/${item.conversation_id}`
                      : `/app/chats/${item.conversation_id}`;

                  return (
                    <div key={item.id} className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#E8E6F3]/40 dark:hover:bg-[#1D1D28]/60 transition-colors">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="h-10 w-10 rounded-xl bg-[#F0EFF7] dark:bg-[#15151E] border border-[#11111B]/10 dark:border-white/[0.08] flex items-center justify-center shrink-0 overflow-hidden">
                          {cat === 'photos' ? (
                            <img src={item.url} alt={item.file_name} className="w-full h-full object-cover" />
                          ) : cat === 'videos' ? (
                            <Film className="h-4 w-4 text-[#7C3AED] dark:text-[#C4B5FD]" />
                          ) : cat === 'voice' ? (
                            <Mic className="h-4 w-4 text-[#7C3AED] dark:text-[#C4B5FD]" />
                          ) : (
                            <FileText className="h-4 w-4 text-[#7C3AED] dark:text-[#C4B5FD]" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#11111B] dark:text-[#F5F5FA] truncate">{item.file_name}</p>
                          <p className="text-xs text-[#52526B] dark:text-[#A1A1B5] truncate">
                            {item.sender_name} · {item.conversation_name} ·{' '}
                            <span className="font-mono text-[11px] tabular-nums">{formatFileSize(item.file_size)}</span>
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {cat === 'photos' && (
                          <Button size="sm" variant="secondary" onClick={() => setPreviewItem(item)}>
                            Preview
                          </Button>
                        )}
                        <Link to={threadLink}>
                          <Button size="sm" variant="outline">
                            Open chat
                          </Button>
                        </Link>
                        <a href={item.url} download={item.file_name}>
                          <Button size="sm" variant="ghost" aria-label={`Download ${item.file_name}`}>
                            <Download className="h-3.5 w-3.5" />
                          </Button>
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {!isLoading && !isError && filteredLinks.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[#71718A] dark:text-[#717184]">
              Shared Links ({filteredLinks.reduce((acc, l) => acc + l.urls.length, 0)})
            </h2>
            <div className="rounded-2xl bg-white dark:bg-[#101016] border border-[#11111B]/10 dark:border-white/[0.08] overflow-hidden divide-y divide-[#11111B]/10 dark:divide-white/[0.06]">
              {filteredLinks.map((entry) => {
                const threadLink =
                  entry.conversation_type === 'group'
                    ? `/app/groups/${entry.conversation_id}`
                    : `/app/chats/${entry.conversation_id}`;
                return (
                  <div key={entry.message_id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {entry.urls.map((url) => (
                          <a
                            key={url}
                            href={url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-xs font-mono text-[#7C3AED] dark:text-[#C4B5FD] hover:underline break-all"
                          >
                            <Link2 className="h-3.5 w-3.5 shrink-0" />
                            {url}
                          </a>
                        ))}
                      </div>
                      <p className="text-xs text-[#52526B] dark:text-[#A1A1B5] line-clamp-1">{entry.content}</p>
                      <p className="font-mono text-[11px] text-[#71718A] dark:text-[#717184] tabular-nums">
                        {entry.sender_name} in {entry.conversation_name} · {new Date(entry.created_at).toLocaleDateString()}
                      </p>
                    </div>
                    <Link to={threadLink} className="shrink-0">
                      <Button size="sm" variant="secondary">
                        <ExternalLink className="h-3.5 w-3.5" />
                        Thread
                      </Button>
                    </Link>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>

      <Modal
        open={Boolean(previewItem)}
        onClose={() => setPreviewItem(null)}
        title={previewItem?.file_name || 'Media preview'}
        maxWidth="xl"
      >
        {previewItem && (
          <div className="space-y-4">
            <div className="rounded-xl overflow-hidden bg-black/90 flex items-center justify-center max-h-[65vh]">
              <img src={previewItem.url} alt={previewItem.file_name} className="max-h-[65vh] w-auto object-contain" />
            </div>
            <div className="flex items-center justify-between gap-3 text-xs text-[#52526B] dark:text-[#A1A1B5]">
              <span>
                Shared by {previewItem.sender_name} in {previewItem.conversation_name}
              </span>
              <a href={previewItem.url} download={previewItem.file_name}>
                <Button size="sm">
                  <Download className="h-3.5 w-3.5" />
                  Download
                </Button>
              </a>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
