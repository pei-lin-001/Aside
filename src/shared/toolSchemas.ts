import type { ToolSchema } from './types'

/**
 * The tools the model may call, and nothing else. This is data, not execution:
 * the renderer needs the schemas to price the request, and the main process
 * needs them to send and dispatch. The tools themselves live in
 * `src/main/tools.ts`.
 *
 * One list for every conversation, every thread and every permission mode: a
 * provider caches by the prefix it was given, and the tool block sits in it. A
 * list that changed with a mode or a thread would end the hit at the tools, and
 * a branch inheriting the main column's history would no longer be a cache hit
 * either. What differs is what happens when a call arrives — see
 * `src/shared/permissions.ts`.
 *
 * File tools are resolved against the conversation's project root; a
 * conversation without one still receives them, and they say so when called.
 */

export interface ToolSpec {
  name: string
  description: string
  parameters: Record<string, unknown>
  /** Writes change the folder, so the reader has to say yes first. */
  mutates?: boolean
}

export const TOOL_SPECS: ToolSpec[] = [
  {
    name: 'ls',
    description: 'List a directory inside the project. Directories are marked with a trailing slash.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Directory relative to the project root. Default "."' }
      }
    }
  },
  {
    name: 'read',
    description:
      'Read a text file inside the project. Returns lines prefixed with their 1-based line number. A GB18030 or UTF-16 text file is decoded first.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path relative to the project root.' },
        offset: { type: 'number', description: 'First line to return (1-based).' },
        limit: { type: 'number', description: 'How many lines to return. Default 400.' }
      },
      required: ['path']
    }
  },
  {
    name: 'grep',
    description:
      'Search file contents under a folder (case-insensitive regular expression). Returns path:line:text. Skips binaries, .git, node_modules, and files over 1 MB.',
    parameters: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'Regular expression to look for.' },
        path: { type: 'string', description: 'Folder relative to the project root. Default "."' },
        glob: {
          type: 'string',
          description: 'Only search files whose path contains this text, e.g. ".md".'
        }
      },
      required: ['pattern']
    }
  },
  {
    name: 'find',
    description:
      'Find files inside the project by a case-insensitive glob: * is any text within a name, ** is any folders, ? is one character. A pattern without "/" matches the file name anywhere; with "/" it matches the path from the project root. Returns sorted relative paths.',
    parameters: {
      type: 'object',
      properties: {
        pattern: {
          type: 'string',
          description: 'Glob to look for, e.g. "**/*.ts" or "src/**/test*".'
        },
        path: {
          type: 'string',
          description: 'Folder to search in, relative to the project root. Default "."'
        },
        hidden: {
          type: 'boolean',
          description: 'Also include hidden files and folders (names starting with ".").'
        }
      },
      required: ['pattern']
    }
  },
  {
    name: 'write',
    description:
      'Create or fully overwrite a text file inside the project. Parent folders are created. Use edit for small changes.',
    mutates: true,
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path relative to the project root.' },
        content: { type: 'string', description: 'Full new contents of the file.' }
      },
      required: ['path', 'content']
    }
  },
  {
    name: 'edit',
    description:
      'Replace one exact occurrence of `old` with `new` in a project file. Fails when `old` is missing or appears more than once.',
    mutates: true,
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'File path relative to the project root.' },
        old: { type: 'string', description: 'Exact text to replace, including indentation.' },
        new: { type: 'string', description: 'Replacement text.' }
      },
      required: ['path', 'old', 'new']
    }
  },
  {
    name: 'branches',
    description:
      'Read this conversation’s branches. Without arguments: every branch (id, the passage it hung off, its title, rounds, last update). With an id: that branch’s whole question-and-answer text.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Branch id, as the list prints it.' }
      }
    }
  }
]

/** The schema list as the provider receives it: every tool, for every thread. */
export function toolSchemas(): ToolSchema[] {
  return TOOL_SPECS.map(({ name, description, parameters }) => ({
    name,
    description,
    parameters
  }))
}

export const mutates = (name: string) =>
  TOOL_SPECS.find((spec) => spec.name === name)?.mutates ?? false
