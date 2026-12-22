import type { LucideIcon } from 'lucide-react-native';
import type { ColorValue } from 'react-native';
import { AirVent, Archive, ArrowRight, ArrowUp, Bell, Brain, Briefcase, Calendar, Camera, Check, CircleAlert, ChevronLeft, ChevronRight, ChevronsUpDown, CircleQuestionMark, Clock, ClipboardList, Droplet, Ellipsis, Eye, Globe, HandHelping, History, Heart, House, Image, LayoutGrid, Lock, LogIn, Maximize2, Mic, MessageSquare, Paperclip, PaintRoller, Pause, Pin, Plus, Receipt, Search, Send, Settings, Share, Smile, Sofa, SquarePen, Star, TextAlignStart, Trash, User, Users, Wallet, Wrench, X, Zap } from 'lucide-react-native';
import { horizonColors } from '@/theme/palette';
import { HouseClean, SofaClean } from './cleaning-icons';

export type IconName = 'login' | 'eye' | 'attach' | 'image' | 'globe' | 'camera' | 'menu' | 'plus' | 'arrowUp' | 'arrowRight' | 'chevron' | 'close' | 'mic' | 'search' | 'chat' | 'home' | 'briefcase' | 'clock' | 'heart' | 'wrench' | 'drop' | 'sofa' | 'paint' | 'grid' | 'gear' | 'bolt' | 'user' | 'help' | 'bell' | 'requests' | 'community' | 'receipt' | 'compose' | 'history' | 'back' | 'check' | 'send' | 'more' | 'share' | 'pin' | 'archive' | 'trash' | 'wallet' | 'star' | 'calendar' | 'aircon' | 'memory' | 'houseClean' | 'sofaClean' | 'helping' | 'chevronsUpDown' | 'lock' | 'smile' | 'expand' | 'alert' | 'pause';

type Props = {
  name: IconName;
  size?: number;
  color?: ColorValue;
  strokeWidth?: number;
  fill?: ColorValue;
};

const glyphs: Record<IconName, LucideIcon> = {
  login: LogIn,
  eye: Eye,
  attach: Paperclip,
  image: Image,
  globe: Globe,
  camera: Camera,
  menu: TextAlignStart,
  plus: Plus,
  arrowUp: ArrowUp,
  arrowRight: ArrowRight,
  chevron: ChevronRight,
  chevronsUpDown: ChevronsUpDown,
  lock: Lock,
  close: X,
  mic: Mic,
  search: Search,
  chat: MessageSquare,
  home: House,
  briefcase: Briefcase,
  clock: Clock,
  heart: Heart,
  wrench: Wrench,
  drop: Droplet,
  sofa: Sofa,
  paint: PaintRoller,
  grid: LayoutGrid,
  aircon: AirVent,
  memory: Brain,
  houseClean: HouseClean,
  sofaClean: SofaClean,
  helping: HandHelping,
  gear: Settings,
  bolt: Zap,
  user: User,
  help: CircleQuestionMark,
  bell: Bell,
  requests: ClipboardList,
  community: Users,
  receipt: Receipt,
  compose: SquarePen,
  history: History,
  back: ChevronLeft,
  check: Check,
  send: Send,
  more: Ellipsis,
  share: Share,
  pin: Pin,
  archive: Archive,
  trash: Trash,
  wallet: Wallet,
  star: Star,
  calendar: Calendar,
  smile: Smile,
  expand: Maximize2,
  alert: CircleAlert,
  pause: Pause,
};

export function Icon({ name, size = 22, color = horizonColors.label, strokeWidth = 2, fill = 'none' }: Props) {
  const Glyph = glyphs[name];
  return <Glyph size={size} color={color} strokeWidth={strokeWidth} fill={fill} accessibilityRole="image"/>;
}
