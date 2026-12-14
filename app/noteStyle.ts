import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import Link from '@tiptap/extension-link';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import { Color, FontFamily, FontSize, TextStyle } from '@tiptap/extension-text-style';
import type { CanvasObject } from './types';

export const textExtensions = [StarterKit.configure({ link: false, underline: false }), Underline, Link.configure({ openOnClick: false }), TaskList, TaskItem.configure({ nested: true }), TextStyle, FontFamily, FontSize, Color];
export type TextAppearance = { color: string | null; opacity: number };
export const textAppearance = (object: CanvasObject): TextAppearance => (object.payload as { appearance?: TextAppearance }).appearance ?? { color: null, opacity: 100 };
export const paperColor = (appearance: TextAppearance) => appearance.color ? `${appearance.color}${Math.round(Math.min(100, Math.max(0, appearance.opacity)) * 255 / 100).toString(16).padStart(2, '0')}` : 'transparent';
