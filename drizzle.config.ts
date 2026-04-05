import { defineConfig } from 'drizzle-kit'
import { join } from 'path'
import { homedir } from 'os'

export default defineConfig({
  schema: './electron/db/schema.ts',
  out: './drizzle',
  dialect: 'sqlite',
  dbCredentials: {
    url: join(homedir(), 'Library/Application Support/web-agent/webagent.db'),
  },
})
