/**
 * Svelte component bindings for the curated glyph allow-list.
 * Kept separate from `iconGlyphs.ts` so the pure-data file (allow-list,
 * type guards) stays vitest-friendly without needing the svelte transform.
 *
 * Tree-shake-friendly: each `lucide-svelte/icons/<name>` is its own module,
 * so only the icons referenced here ship in the bundle.
 */

import type { Component } from 'svelte';

import Folder from 'lucide-svelte/icons/folder';
import FolderOpen from 'lucide-svelte/icons/folder-open';
import File from 'lucide-svelte/icons/file';
import FileText from 'lucide-svelte/icons/file-text';
import Image from 'lucide-svelte/icons/image';
import Book from 'lucide-svelte/icons/book';
import Target from 'lucide-svelte/icons/target';
import Gem from 'lucide-svelte/icons/gem';
import Home from 'lucide-svelte/icons/house';
import Wrench from 'lucide-svelte/icons/wrench';
import LampDesk from 'lucide-svelte/icons/lamp-desk';
import Archive from 'lucide-svelte/icons/archive';
import Trash2 from 'lucide-svelte/icons/trash-2';
import Bookmark from 'lucide-svelte/icons/bookmark';
import Pin from 'lucide-svelte/icons/pin';
import Star from 'lucide-svelte/icons/star';
import Tag from 'lucide-svelte/icons/tag';
import ListChecks from 'lucide-svelte/icons/list-checks';
import CalendarDays from 'lucide-svelte/icons/calendar-days';
import Database from 'lucide-svelte/icons/database';
import GitFork from 'lucide-svelte/icons/git-fork';
import Palette from 'lucide-svelte/icons/palette';
import Brain from 'lucide-svelte/icons/brain';
import Heart from 'lucide-svelte/icons/heart';
import Zap from 'lucide-svelte/icons/zap';
import Bug from 'lucide-svelte/icons/bug';
import Info from 'lucide-svelte/icons/info';
import Search from 'lucide-svelte/icons/search';
import Settings from 'lucide-svelte/icons/settings';
import Users from 'lucide-svelte/icons/users';
import Lock from 'lucide-svelte/icons/lock';
import Key from 'lucide-svelte/icons/key';
import Cloud from 'lucide-svelte/icons/cloud';
import Download from 'lucide-svelte/icons/download';
import Upload from 'lucide-svelte/icons/upload';
import Link from 'lucide-svelte/icons/link';
import Mail from 'lucide-svelte/icons/mail';
import MessageSquare from 'lucide-svelte/icons/message-square';
import Clock from 'lucide-svelte/icons/clock';
import Map from 'lucide-svelte/icons/map';
import Compass from 'lucide-svelte/icons/compass';
import Rocket from 'lucide-svelte/icons/rocket';
import FlaskConical from 'lucide-svelte/icons/flask-conical';
import Code from 'lucide-svelte/icons/code';
import Terminal from 'lucide-svelte/icons/terminal';
import Music from 'lucide-svelte/icons/music';
import Camera from 'lucide-svelte/icons/camera';
import Video from 'lucide-svelte/icons/video';
import Phone from 'lucide-svelte/icons/phone';
import Wifi from 'lucide-svelte/icons/wifi';
import Sun from 'lucide-svelte/icons/sun';
import Moon from 'lucide-svelte/icons/moon';
import Save from 'lucide-svelte/icons/save';
import Copy from 'lucide-svelte/icons/copy';
import Clipboard from 'lucide-svelte/icons/clipboard';
import Share from 'lucide-svelte/icons/share';
import Bell from 'lucide-svelte/icons/bell';
import Flag from 'lucide-svelte/icons/flag';
import Award from 'lucide-svelte/icons/award';
import Trophy from 'lucide-svelte/icons/trophy';
import GraduationCap from 'lucide-svelte/icons/graduation-cap';
import Briefcase from 'lucide-svelte/icons/briefcase';
import ShoppingCart from 'lucide-svelte/icons/shopping-cart';
import CreditCard from 'lucide-svelte/icons/credit-card';
import Wallet from 'lucide-svelte/icons/wallet';
import Gift from 'lucide-svelte/icons/gift';
import Coffee from 'lucide-svelte/icons/coffee';
import Utensils from 'lucide-svelte/icons/utensils';
import Plane from 'lucide-svelte/icons/plane';
import Car from 'lucide-svelte/icons/car';
import Bike from 'lucide-svelte/icons/bike';
import Bus from 'lucide-svelte/icons/bus';
import Footprints from 'lucide-svelte/icons/footprints';
import Activity from 'lucide-svelte/icons/activity';
import Dumbbell from 'lucide-svelte/icons/dumbbell';
import Leaf from 'lucide-svelte/icons/leaf';
import Trees from 'lucide-svelte/icons/trees';
import Flower from 'lucide-svelte/icons/flower';
import Snowflake from 'lucide-svelte/icons/snowflake';
import Umbrella from 'lucide-svelte/icons/umbrella';
import Send from 'lucide-svelte/icons/send';
import Inbox from 'lucide-svelte/icons/inbox';
import List from 'lucide-svelte/icons/list';
import FolderTree from 'lucide-svelte/icons/folder-tree';
import FileCode from 'lucide-svelte/icons/file-code';
import FileClock from 'lucide-svelte/icons/file-clock';
import FileCog from 'lucide-svelte/icons/file-cog';
import FileSearch from 'lucide-svelte/icons/file-search';
import FileStack from 'lucide-svelte/icons/file-stack';
import FileSymlink from 'lucide-svelte/icons/file-symlink';
import Hash from 'lucide-svelte/icons/hash';
import AtSign from 'lucide-svelte/icons/at-sign';
import Circle from 'lucide-svelte/icons/circle';
import Square from 'lucide-svelte/icons/square';
import Triangle from 'lucide-svelte/icons/triangle';
import Hexagon from 'lucide-svelte/icons/hexagon';
import Package from 'lucide-svelte/icons/package';
import Layers from 'lucide-svelte/icons/layers';
import Pen from 'lucide-svelte/icons/pen';
import Highlighter from 'lucide-svelte/icons/highlighter';
import Table from 'lucide-svelte/icons/table';
import Share2 from 'lucide-svelte/icons/share-2';
import PenTool from 'lucide-svelte/icons/pen-tool';
import PenLine from 'lucide-svelte/icons/pen-line';
import Plus from 'lucide-svelte/icons/plus';
import Calendar from 'lucide-svelte/icons/calendar';
import ChevronsUpDown from 'lucide-svelte/icons/chevrons-up-down';
import ChevronRight from 'lucide-svelte/icons/chevron-right';
import ChevronDown from 'lucide-svelte/icons/chevron-down';
import Bold from 'lucide-svelte/icons/bold';
import Italic from 'lucide-svelte/icons/italic';
import SquareCheckBig from 'lucide-svelte/icons/square-check-big';
import Quote from 'lucide-svelte/icons/quote';
import Feather from 'lucide-svelte/icons/feather';
import Scan from 'lucide-svelte/icons/scan';
import Check from 'lucide-svelte/icons/check';
import X from 'lucide-svelte/icons/x';
import Columns3 from 'lucide-svelte/icons/columns-3';
import MousePointer2 from 'lucide-svelte/icons/mouse-pointer-2';
import Lasso from 'lucide-svelte/icons/lasso';
import Pencil from 'lucide-svelte/icons/pencil';
import Eraser from 'lucide-svelte/icons/eraser';
import Diamond from 'lucide-svelte/icons/diamond';
import Minus from 'lucide-svelte/icons/minus';
import MoveUpRight from 'lucide-svelte/icons/move-up-right';
import Type from 'lucide-svelte/icons/type';
import Frame from 'lucide-svelte/icons/frame';
import Group from 'lucide-svelte/icons/group';
import Undo2 from 'lucide-svelte/icons/undo-2';
import Redo2 from 'lucide-svelte/icons/redo-2';
import ZoomIn from 'lucide-svelte/icons/zoom-in';
import ZoomOut from 'lucide-svelte/icons/zoom-out';
import ArrowUpRight from 'lucide-svelte/icons/arrow-up-right';
import Settings2 from 'lucide-svelte/icons/settings-2';
import Ruler from 'lucide-svelte/icons/ruler';

import type { IconGlyph } from './iconGlyphs';

export const iconGlyphComponents: Record<IconGlyph, Component> = {
  folder: Folder as unknown as Component,
  'folder-open': FolderOpen as unknown as Component,
  file: File as unknown as Component,
  'file-text': FileText as unknown as Component,
  image: Image as unknown as Component,
  book: Book as unknown as Component,
  target: Target as unknown as Component,
  gem: Gem as unknown as Component,
  home: Home as unknown as Component,
  wrench: Wrench as unknown as Component,
  'lamp-desk': LampDesk as unknown as Component,
  archive: Archive as unknown as Component,
  'trash-2': Trash2 as unknown as Component,
  bookmark: Bookmark as unknown as Component,
  pin: Pin as unknown as Component,
  star: Star as unknown as Component,
  tag: Tag as unknown as Component,
  'list-checks': ListChecks as unknown as Component,
  'calendar-days': CalendarDays as unknown as Component,
  database: Database as unknown as Component,
  'git-fork': GitFork as unknown as Component,
  palette: Palette as unknown as Component,
  brain: Brain as unknown as Component,
  heart: Heart as unknown as Component,
  zap: Zap as unknown as Component,
  bug: Bug as unknown as Component,
  info: Info as unknown as Component,
  search: Search as unknown as Component,
  settings: Settings as unknown as Component,
  users: Users as unknown as Component,
  lock: Lock as unknown as Component,
  key: Key as unknown as Component,
  cloud: Cloud as unknown as Component,
  download: Download as unknown as Component,
  upload: Upload as unknown as Component,
  link: Link as unknown as Component,
  mail: Mail as unknown as Component,
  'message-square': MessageSquare as unknown as Component,
  clock: Clock as unknown as Component,
  map: Map as unknown as Component,
  compass: Compass as unknown as Component,
  rocket: Rocket as unknown as Component,
  'flask-conical': FlaskConical as unknown as Component,
  code: Code as unknown as Component,
  terminal: Terminal as unknown as Component,
  music: Music as unknown as Component,
  camera: Camera as unknown as Component,
  video: Video as unknown as Component,
  phone: Phone as unknown as Component,
  wifi: Wifi as unknown as Component,
  sun: Sun as unknown as Component,
  moon: Moon as unknown as Component,
  save: Save as unknown as Component,
  copy: Copy as unknown as Component,
  clipboard: Clipboard as unknown as Component,
  share: Share as unknown as Component,
  bell: Bell as unknown as Component,
  flag: Flag as unknown as Component,
  award: Award as unknown as Component,
  trophy: Trophy as unknown as Component,
  'graduation-cap': GraduationCap as unknown as Component,
  briefcase: Briefcase as unknown as Component,
  'shopping-cart': ShoppingCart as unknown as Component,
  'credit-card': CreditCard as unknown as Component,
  wallet: Wallet as unknown as Component,
  gift: Gift as unknown as Component,
  coffee: Coffee as unknown as Component,
  utensils: Utensils as unknown as Component,
  plane: Plane as unknown as Component,
  car: Car as unknown as Component,
  bike: Bike as unknown as Component,
  bus: Bus as unknown as Component,
  footprints: Footprints as unknown as Component,
  activity: Activity as unknown as Component,
  dumbbell: Dumbbell as unknown as Component,
  leaf: Leaf as unknown as Component,
  trees: Trees as unknown as Component,
  flower: Flower as unknown as Component,
  snowflake: Snowflake as unknown as Component,
  umbrella: Umbrella as unknown as Component,
  send: Send as unknown as Component,
  inbox: Inbox as unknown as Component,
  list: List as unknown as Component,
  'folder-tree': FolderTree as unknown as Component,
  'file-code': FileCode as unknown as Component,
  'file-clock': FileClock as unknown as Component,
  'file-cog': FileCog as unknown as Component,
  'file-search': FileSearch as unknown as Component,
  'file-stack': FileStack as unknown as Component,
  'file-symlink': FileSymlink as unknown as Component,
  hash: Hash as unknown as Component,
  'at-sign': AtSign as unknown as Component,
  circle: Circle as unknown as Component,
  square: Square as unknown as Component,
  triangle: Triangle as unknown as Component,
  hexagon: Hexagon as unknown as Component,
  package: Package as unknown as Component,
  layers: Layers as unknown as Component,
  pen: Pen as unknown as Component,
  highlighter: Highlighter as unknown as Component,
  table: Table as unknown as Component,
  'share-2': Share2 as unknown as Component,
  'pen-tool': PenTool as unknown as Component,
  'pen-line': PenLine as unknown as Component,
  plus: Plus as unknown as Component,
  calendar: Calendar as unknown as Component,
  'chevrons-up-down': ChevronsUpDown as unknown as Component,
  'chevron-right': ChevronRight as unknown as Component,
  'chevron-down': ChevronDown as unknown as Component,
  bold: Bold as unknown as Component,
  italic: Italic as unknown as Component,
  'square-check-big': SquareCheckBig as unknown as Component,
  quote: Quote as unknown as Component,
  feather: Feather as unknown as Component,
  scan: Scan as unknown as Component,
  check: Check as unknown as Component,
  x: X as unknown as Component,
  'columns-3': Columns3 as unknown as Component,
  'mouse-pointer-2': MousePointer2 as unknown as Component,
  lasso: Lasso as unknown as Component,
  pencil: Pencil as unknown as Component,
  eraser: Eraser as unknown as Component,
  diamond: Diamond as unknown as Component,
  minus: Minus as unknown as Component,
  'move-up-right': MoveUpRight as unknown as Component,
  type: Type as unknown as Component,
  frame: Frame as unknown as Component,
  group: Group as unknown as Component,
  'undo-2': Undo2 as unknown as Component,
  'redo-2': Redo2 as unknown as Component,
  'zoom-in': ZoomIn as unknown as Component,
  'zoom-out': ZoomOut as unknown as Component,
  'arrow-up-right': ArrowUpRight as unknown as Component,
  'settings-2': Settings2 as unknown as Component,
  ruler: Ruler as unknown as Component,
};
