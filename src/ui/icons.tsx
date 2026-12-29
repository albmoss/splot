import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

function Icon({ children, ...props }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

export const UndoIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M8.25 4.75 3.5 9.5l4.75 4.75M4 9.5h11.25a5 5 0 0 1 0 10H11" />
  </Icon>
);

export const RedoIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="m15.75 4.75 4.75 4.75-4.75 4.75M20 9.5H8.75a5 5 0 0 0 0 10H13" />
  </Icon>
);

export const LockIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="4.5" y="10" width="15" height="11" rx="3" />
    <path d="M8 10V7a4 4 0 0 1 8 0v3M12 14.5v2" />
  </Icon>
);

export const ComposeIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M11 4.5H6.5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V13" />
    <path d="M17.6 3.9a1.9 1.9 0 0 1 2.7 2.7L12.5 14.4 9 15.1l.7-3.5z" />
  </Icon>
);

export const PlusIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 5v14M5 12h14" />
  </Icon>
);

export const OrderIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M3 6h10M3 11h7M3 16h4M17 6v13m-4-4 4 4 4-4" />
  </Icon>
);

export const GripIcon = (p: IconProps) => (
  <Icon {...p} strokeWidth="3">
    <path d="M9 5h0m6 0h0M9 12h0m6 0h0M9 19h0m6 0h0" />
  </Icon>
);

export const ChecklistIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="5.5" cy="7" r="2.2" />
    <path d="m4.5 7 .8.8 1.5-1.6" />
    <circle cx="5.5" cy="17" r="2.2" />
    <path d="M10.5 7h9M10.5 17h9" />
  </Icon>
);

export const AttachIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="m20 11.5-7.8 7.8a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8" />
  </Icon>
);

export const PasteIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M8 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2" />
    <rect x="8" y="2" width="8" height="5" rx="1.5" />
    <path d="M8 12h8m-8 5h5" />
  </Icon>
);

export const SyncIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M20 12a8 8 0 0 1-14.2 5M4 12a8 8 0 0 1 14.2-5" />
    <path d="M18.5 3v4.2h-4.2M5.5 21v-4.2h4.2" />
  </Icon>
);

export const ShareIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 15V3.5M8 7.5l4-4 4 4" />
    <path d="M8.5 10.5H7a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-1.5" />
  </Icon>
);

export const TableIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2.5" />
    <path d="M3.5 9.5h17M3.5 14.5h17M9.5 9.5v10M14.5 9.5v10" />
  </Icon>
);

export const BulletListIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="5" cy="7" r="1.2" fill="currentColor" stroke="none" />
    <circle cx="5" cy="12" r="1.2" fill="currentColor" stroke="none" />
    <circle cx="5" cy="17" r="1.2" fill="currentColor" stroke="none" />
    <path d="M9.5 7h10M9.5 12h10M9.5 17h10" />
  </Icon>
);

export const NumberedListIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 5.5h1.5v4M4 9.5h3M4 14.5c0-1 .7-1.5 1.5-1.5s1.5.5 1.5 1.3c0 1.2-3 2-3 3.7h3" strokeWidth="1.4" />
    <path d="M10.5 7h9M10.5 16h9" />
  </Icon>
);

export const QuoteIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M5 5v14" strokeWidth="2.4" />
    <path d="M10 8h9M10 12h9M10 16h6" />
  </Icon>
);

export const IndentIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 5h16M11 10h9M11 14h9M4 19h16M4 9.5l3 2.5-3 2.5" />
  </Icon>
);

export const OutdentIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 5h16M11 10h9M11 14h9M4 19h16M7 9.5 4 12l3 2.5" />
  </Icon>
);

export const MoreIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="6" cy="12" r="1.5" fill="currentColor" stroke="none" />
    <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
    <circle cx="18" cy="12" r="1.5" fill="currentColor" stroke="none" />
  </Icon>
);

export const SearchIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="10.5" cy="10.5" r="6" />
    <path d="m15 15 4.5 4.5" />
  </Icon>
);

export const BackIcon = (p: IconProps) => (
  <Icon strokeWidth="2.4" {...p}>
    <path d="M14.5 5 7.5 12l7 7" />
  </Icon>
);

export const PinIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M9 4h6l-1 5 3 3H7l3-3z" />
    <path d="M12 12v8" />
  </Icon>
);

export const UnpinIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M9 4h6l-1 5 3 3H7l3-3z" />
    <path d="M12 12v8M4 4l16 16" />
  </Icon>
);

export const TrashIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4.5 6.5h15M9.5 6.5V4.8c0-.5.4-.8.8-.8h3.4c.5 0 .8.3.8.8v1.7" />
    <path d="m6.5 6.5.8 12.2c.1 1 .9 1.8 1.9 1.8h5.6c1 0 1.8-.8 1.9-1.8l.8-12.2" />
  </Icon>
);

export const TrashFillIcon = (p: IconProps) => (
  <Icon strokeWidth="2" {...p}>
    <path d="M4.5 6.5h15M9.5 6.5V4.8c0-.5.4-.8.8-.8h3.4c.5 0 .8.3.8.8v1.7" />
    <path d="m6.5 6.5.8 12.2c.1 1 .9 1.8 1.9 1.8h5.6c1 0 1.8-.8 1.9-1.8l.8-12.2z" fill="currentColor" />
  </Icon>
);

const folderPath = "M3.5 7.5v10a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2h-6.6l-1.8-2.2a1.5 1.5 0 0 0-1.2-.6H5.5a2 2 0 0 0-2 2z";

export const FolderIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d={folderPath} />
    <path d="M3.5 10h17" />
  </Icon>
);

export const FolderPlusIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d={folderPath} />
    <path d="M12 11v6M9 14h6" />
  </Icon>
);

export const FolderFillIcon = (p: IconProps) => (
  <Icon strokeWidth="2" {...p}>
    <path d={folderPath} fill="currentColor" />
  </Icon>
);

export const ChevronIcon = (p: IconProps) => (
  <Icon strokeWidth="2.2" {...p}>
    <path d="m9.5 5.5 6.5 6.5-6.5 6.5" />
  </Icon>
);

export const TagIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 12.5V5.3A1.3 1.3 0 0 1 5.3 4h7.2a2 2 0 0 1 1.4.6l6.5 6.5a1.8 1.8 0 0 1 0 2.5l-6.8 6.8a1.8 1.8 0 0 1-2.5 0l-6.5-6.5a2 2 0 0 1-.6-1.4Z" />
    <circle cx="8.5" cy="8.5" r="1" />
  </Icon>
);

export const CheckIcon = (p: IconProps) => (
  <Icon strokeWidth="2.4" {...p}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </Icon>
);

export const HistoryIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M3.5 12a8.5 8.5 0 1 0 2.5-6" />
    <path d="M3.5 4v4h4" />
    <path d="M12 8v4.5l3 1.8" />
  </Icon>
);

export const RestoreIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M9 14 4.5 9.5 9 5" />
    <path d="M4.5 9.5H15a4.5 4.5 0 0 1 0 9h-3" />
  </Icon>
);

export const SettingsIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
    <circle cx="12" cy="12" r="3" />
  </Icon>
);

export const CloseIcon = (p: IconProps) => (
  <Icon strokeWidth="2.2" {...p}>
    <path d="m6.5 6.5 11 11M17.5 6.5l-11 11" />
  </Icon>
);

export const ColumnBeforeIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="12" y="4" width="8" height="16" rx="1.5" />
    <path d="M12 9.5h8M12 14.5h8M6 9v6M3 12h6" />
  </Icon>
);

export const ColumnAfterIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="4" y="4" width="8" height="16" rx="1.5" />
    <path d="M4 9.5h8M4 14.5h8M18 9v6M15 12h6" />
  </Icon>
);

export const RowAboveIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="4" y="12" width="16" height="8" rx="1.5" />
    <path d="M9.5 12v8M14.5 12v8M12 3v6M9 6h6" />
  </Icon>
);

export const RowBelowIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="4" y="4" width="16" height="8" rx="1.5" />
    <path d="M9.5 4v8M14.5 4v8M12 15v6M9 18h6" />
  </Icon>
);

export const CopyIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="8.5" y="8.5" width="11" height="11" rx="2" />
    <path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
  </Icon>
);

export const BoardIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="4" y="4" width="7" height="9" rx="1.8" />
    <rect x="13" y="4" width="7" height="5" rx="1.8" />
    <rect x="4" y="15" width="7" height="5" rx="1.8" />
    <rect x="13" y="11" width="7" height="9" rx="1.8" />
  </Icon>
);

export const InboxIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M4 13.5 6.4 6.2A2 2 0 0 1 8.3 4.8h7.4a2 2 0 0 1 1.9 1.4L20 13.5V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />
    <path d="M4 13.5h4.5l1.2 2h4.6l1.2-2H20" />
  </Icon>
);

export const LinkIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M10 14a4.2 4.2 0 0 0 6 0l3-3a4.2 4.2 0 0 0-6-6l-1 1" />
    <path d="M14 10a4.2 4.2 0 0 0-6 0l-3 3a4.2 4.2 0 0 0 6 6l1-1" />
  </Icon>
);

export const PhotoIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.5" y="5" width="17" height="14" rx="2.5" />
    <circle cx="9" cy="10" r="1.6" />
    <path d="m20.5 15.5-4.2-4.2a1.2 1.2 0 0 0-1.7 0L7 19" />
  </Icon>
);

export const TextIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M5 6.5h14M5 11h14M5 15.5h9" />
  </Icon>
);

export const ListPlusIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="5" cy="6.5" r="1.9" />
    <circle cx="5" cy="12.5" r="1.9" />
    <path d="M9.5 6.5h10M9.5 12.5h5M18 15v6M15 18h6" />
  </Icon>
);

export const RenameIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M15.6 4.6a2.1 2.1 0 0 1 3 3L8.2 18l-4 1 1-4z" />
  </Icon>
);

export const KeyIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="8.5" cy="14.5" r="4" />
    <path d="m11.5 11.5 8-8M16.5 6.5l2.5 2.5M14 9l2 2" />
  </Icon>
);

export const IdeaIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.8 10.6c.7.6 1.3 1.5 1.4 2.4h4.8c.1-.9.7-1.8 1.4-2.4A6 6 0 0 0 12 3Z" />
  </Icon>
);

export const ThumbUpIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M7 11v9H4.5a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1H7Zm0 0 3.3-6.4a1.5 1.5 0 0 1 2.8.8L12.5 10h6a2 2 0 0 1 2 2.4l-1.2 6a2 2 0 0 1-2 1.6H7" />
  </Icon>
);

export const ThumbDownIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M7 13V4H4.5a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1H7Zm0 0 3.3 6.4a1.5 1.5 0 0 0 2.8-.8L12.5 14h6a2 2 0 0 0 2-2.4l-1.2-6a2 2 0 0 0-2-1.6H7" />
  </Icon>
);

export const ExternalLinkIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M15 4h5v5M10 14 20 4M19 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5" />
  </Icon>
);

export const FeedIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="4" y="4" width="16" height="16" rx="2.5" />
    <path d="M8 8.5h8M8 12h8M8 15.5h5" />
  </Icon>
);

export const NoteIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M7 3.5h7l5 5v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2Z" />
    <path d="M14 3.5v5h5M8.5 12h7M8.5 15.5h4.5" />
  </Icon>
);

export const PanelsIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.5" y="4.5" width="4.5" height="15" rx="1.3" />
    <rect x="9.75" y="4.5" width="4.5" height="10.5" rx="1.3" />
    <rect x="16" y="4.5" width="4.5" height="13" rx="1.3" />
  </Icon>
);

export const CanvasIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M8 3.5H5a1.5 1.5 0 0 0-1.5 1.5v3M16 3.5h3A1.5 1.5 0 0 1 20.5 5v3M20.5 16v3a1.5 1.5 0 0 1-1.5 1.5h-3M8 20.5H5A1.5 1.5 0 0 1 3.5 19v-3" />
    <rect x="7.5" y="8.5" width="9" height="7" rx="1.5" />
  </Icon>
);

export const GridViewIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
    <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" />
    <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
    <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" />
  </Icon>
);

export const ColumnsViewIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3.5" y="4.5" width="4.5" height="15" rx="1.2" />
    <rect x="9.75" y="4.5" width="4.5" height="15" rx="1.2" />
    <rect x="16" y="4.5" width="4.5" height="15" rx="1.2" />
  </Icon>
);

export const SquareCardIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="4.5" y="4.5" width="15" height="15" rx="2.5" />
  </Icon>
);

export const RectCardIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="3" y="6" width="18" height="12" rx="2.5" />
  </Icon>
);

export const BookmarkPlusIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M6.5 4.5h11a1.5 1.5 0 0 1 1.5 1.5v14l-7-4-7 4V6a1.5 1.5 0 0 1 1.5-1.5Z" />
    <path d="M12 8v5M9.5 10.5h5" />
  </Icon>
);

export const CheckCircleIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="m8.5 12.2 2.4 2.4 4.8-5" />
  </Icon>
);

export const GlobeIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M3.8 12h16.4M12 3.5c2.6 2.5 3.6 5.4 3.6 8.5s-1 6-3.6 8.5c-2.6-2.5-3.6-5.4-3.6-8.5s1-6 3.6-8.5Z" />
  </Icon>
);

export const EditIcon = RenameIcon;

export const ArrowLeftIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M19 12H5M11 6l-6 6 6 6" />
  </Icon>
);

export const ArrowRightIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M5 12h14M13 6l6 6-6 6" />
  </Icon>
);

export const GalleryIcon = PhotoIcon;

export const MaximizeIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M15 4h5v5M9 20H4v-5M20 4l-6 6M4 20l6-6" />
  </Icon>
);

export const MinimizeIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M14 10h6V4M10 14H4v6M20 4l-6 6M4 20l6-6" />
  </Icon>
);
