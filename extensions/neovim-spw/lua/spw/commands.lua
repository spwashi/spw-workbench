-- lua/spw/commands.lua — Spw user commands for Neovim
local lsp = require('spw.lsp')
local nav = require('spw.navigation')
local instruments = require('spw.instruments')
local inspect = require('spw.inspect')
local M = {}

---@param msg string
---@param level integer
local function notify(msg, level)
  if vim.notify then
    vim.notify(msg, level, { title = 'spw' })
  end
end

function M.setup()
  if vim.g._spw_lsp_commands_loaded then return end
  vim.g._spw_lsp_commands_loaded = true

  require('spw.commit').setup()

  vim.api.nvim_create_user_command('SpwCommit', function(opts) require('spw.commit').open_command(opts.args) end, {
    nargs = '?',
    desc = 'Open the git commit under the cursor (or the one named) as a read-only buffer',
  })

  vim.api.nvim_create_user_command('SpwCommitFiles', function(opts) require('spw.commit').files_command(opts.args) end, {
    nargs = '?',
    desc = 'List the files the commit under the cursor (or the one named) changed in the quickfix list',
  })

  vim.api.nvim_create_user_command('SpwRestart', lsp.restart, {
    desc = 'Restart the Spw LSP server',
  })

  vim.api.nvim_create_user_command('SpwInlayHints', function()
    if vim.lsp.inlay_hint then
      local enabled = vim.lsp.inlay_hint.is_enabled({ bufnr = 0 })
      vim.lsp.inlay_hint.enable(not enabled, { bufnr = 0 })
    end
  end, { desc = 'Toggle Spw inlay hints for current buffer' })

  vim.api.nvim_create_user_command('SpwStop', lsp.stop, {
    desc = 'Stop the Spw LSP server',
  })

  vim.api.nvim_create_user_command('SpwForm', instruments.form, {
    desc = 'Inspect current Spw form through the live LSP document',
  })

  vim.api.nvim_create_user_command('SpwStack', instruments.stack, {
    desc = 'Inspect current Spw surface stack through the live LSP document',
  })

  vim.api.nvim_create_user_command('SpwParticleField', function()
    instruments.card('spw/particleField', 'Spw ParticleField')
  end, { desc = 'Inspect particles in the live buffer' })

  vim.api.nvim_create_user_command('SpwKinematics', function()
    instruments.card('spw/kinematics', 'Spw Kinematics')
  end, { desc = 'Inspect kinematics in the live buffer' })

  vim.api.nvim_create_user_command('SpwManageCache', instruments.manage_cache, {
    desc = 'Inspect or change the language server cache',
  })

  vim.api.nvim_create_user_command('SpwCache', instruments.cache, {
    desc = 'Inspect Spw LSP session cache reflection',
  })

  vim.api.nvim_create_user_command('SpwInspect', function(opts)
    inspect.inspect(opts.fargs[1], opts)
  end, {
    nargs = '?',
    range = true,
    complete = function() return require('spw.cli').inspect_stages end,
    desc = 'Progressive source products through tokens|structure|trace (default trace) for the saved file, or a range via --text',
  })

  vim.api.nvim_create_user_command('SpwFingerprint', inspect.fingerprint, {
    range = true,
    desc = 'AST node-type fingerprint of the selection or current line (spw fingerprint --expr=)',
  })

  vim.api.nvim_create_user_command('SpwMemory', inspect.memory, {
    desc = 'Runtime memory status and dumps (spw inspect memory, spw mem list)',
  })

  vim.api.nvim_create_user_command('SpwPerf', inspect.perf, {
    desc = "pathRef count with walk/parse timing for the file's folder (spw query --count --stats)",
  })

  vim.api.nvim_create_user_command('SpwProject', inspect.project, {
    desc = 'EmitDocument intermediate form of the saved file (spw emit ir; read-only)',
  })

  vim.api.nvim_create_user_command('SpwQuest', function(opts)
    require('spw.quest').command(opts.fargs)
  end, {
    nargs = '*',
    complete = function(arglead, cmdline) return require('spw.quest').complete(arglead, cmdline) end,
    desc = 'Open quest panels (spw quest --json); :SpwQuest check [step] checks the current line',
  })

  vim.api.nvim_create_user_command('SpwRename', function() vim.lsp.buf.rename() end, {
    desc = 'Rename Spw symbol through the standard LSP capability',
  })

  vim.api.nvim_create_user_command('SpwRefactorPlan', function(opts)
    local run = function(spec)
      if spec and vim.trim(spec) ~= '' then instruments.refactor_plan(spec) end
    end
    if opts.args ~= '' then
      run(opts.args)
    else
      vim.ui.input({ prompt = 'Spw rename plan (kind:from=to): ' }, run)
    end
  end, {
    nargs = '?',
    desc = 'Preview a plan-only Spw corpus refactor (mark|anchor|case|mood:from=to)',
  })

  vim.api.nvim_create_user_command('SpwOpenRef', function()
    nav.open_ref_under_cursor({ jump_anchor = true })
  end, {
    desc = 'Open Spw reference under cursor and jump to #anchor',
  })

  vim.api.nvim_create_user_command('SpwPeekRef', function()
    nav.peek_ref_under_cursor({ jump_anchor = true })
  end, {
    desc = 'Preview Spw reference under cursor and jump to #anchor',
  })

  vim.api.nvim_create_user_command('SpwOperatorFreq', function()
    lsp.request_custom('spw/operatorFrequency', {
      uri = vim.uri_from_bufnr(0),
    }, function(err, result)
      if err or not result then
        notify('operatorFrequency failed', vim.log.levels.WARN)
        return
      end
      local lines = { '# Spw operator frequency', 'dominant: ' .. tostring(result.dominantOperator), '' }
      for _, e in ipairs(result.entries or {}) do
        table.insert(lines, string.format('%s  %d  %.1f%%', e.operator, e.count, e.percent))
      end
      local buf = vim.api.nvim_create_buf(false, true)
      vim.api.nvim_buf_set_lines(buf, 0, -1, false, lines)
      vim.bo[buf].filetype = 'markdown'
      vim.cmd('split')
      vim.api.nvim_win_set_buf(0, buf)
    end)
  end, { desc = 'Show operator frequency for current buffer' })

  vim.api.nvim_create_user_command('SpwPhase', function()
    local row, col = unpack(vim.api.nvim_win_get_cursor(0))
    lsp.request_custom('spw/phaseContext', {
      uri = vim.uri_from_bufnr(0),
      position = { line = row - 1, character = col },
    }, function(err, result)
      if err or not result then
        notify('phaseContext failed', vim.log.levels.WARN)
        return
      end
      if not result.sigil then
        notify('No sigil under cursor', vim.log.levels.INFO)
        return
      end
      notify(string.format(
        'sigil=%s phase=%s  %s — %s',
        tostring(result.sigil),
        tostring(result.phase),
        tostring(result.role or ''),
        tostring(result.physics or '')
      ), vim.log.levels.INFO)
    end)
  end, { desc = 'Show spirit-phase context at cursor' })

  vim.api.nvim_create_user_command('SpwFormSeq', function(opts)
    local notation = opts.args ~= '' and opts.args or '& => {&} => {&[#label]} => {&<#tag>_label}'
    lsp.request_custom('spw/formSequence', {
      notation = notation,
      catalog = true,
    }, function(err, result)
      if err or not result then
        notify('formSequence failed', vim.log.levels.WARN)
        return
      end
      local lines = { '# Form sequence', result.notation or '', '' }
      for i, s in ipairs(result.steps or {}) do
        table.insert(lines, string.format('%d. [%s] %s', i - 1, s.op, s.surface))
      end
      local buf = vim.api.nvim_create_buf(false, true)
      vim.api.nvim_buf_set_lines(buf, 0, -1, false, lines)
      vim.bo[buf].filetype = 'markdown'
      vim.cmd('split')
      vim.api.nvim_win_set_buf(0, buf)
    end)
  end, { nargs = '?', desc = 'Explain form sequence (default confluence wrap)' })

  vim.api.nvim_create_user_command('SpwTemperature', function()
    lsp.request_custom('spw/workspaceTemperature', {}, function(err, result)
      if err or not result or type(result.dualReadSpw) ~= 'string' then
        notify('workspaceTemperature failed', vim.log.levels.WARN)
        return
      end
      local entries = result.entries or {}
      local lines = vim.split(result.dualReadSpw, '\n', { plain = true })
      if #entries == 0 then
        table.insert(lines, '')
        table.insert(lines, '(empty — open/save .spw files to warm tiers)')
      end
      local buf = vim.api.nvim_create_buf(false, true)
      vim.api.nvim_buf_set_lines(buf, 0, -1, false, lines)
      vim.bo[buf].filetype = 'spw'
      vim.cmd('split')
      vim.api.nvim_win_set_buf(0, buf)
    end)
  end, { desc = 'Show workspace temperature tiers (Spw dual-read)' })

  vim.api.nvim_create_user_command('SpwInsertFormWrap', function()
    local row, col = unpack(vim.api.nvim_win_get_cursor(0))
    local text = '& => {&} => {&[#label]}'
    vim.api.nvim_buf_set_text(0, row - 1, col, row - 1, col, { text })
  end, { desc = 'Insert confluence form wrap sequence at cursor' })

  vim.api.nvim_create_user_command('SpwRefsQuickfix', nav.references_to_quickfix, {
    desc = 'Populate quickfix with unresolved Spw references in current buffer',
  })

  vim.api.nvim_create_user_command('SpwCodeAction', nav.code_action_under_cursor, {
    desc = 'Spw local code actions under cursor',
  })

  vim.api.nvim_create_user_command('SpwWrapContainer', function(opts)
    local form = require('spw.form')
    local label = opts.args ~= '' and opts.args or 'label'
    form.wrap_selection_in_container(label)
  end, { nargs = '?', range = true, desc = 'Wrap visual selection or word under cursor in Spw container' })

  vim.api.nvim_create_user_command('SpwActivity', function()
    local uri = vim.uri_from_bufnr(0)
    lsp.request_custom('spw/activity', {
      textDocument = { uri = uri },
    }, function(err, result)
      if err or not result then
        notify('spw/activity request failed', vim.log.levels.WARN)
        return
      end
      local surface_str = ''
      if result.surface then
        surface_str = string.format('\n  Active surface: visits=%d age=%d',
          result.surface.visits or 0, result.surface.accessAgeRequests or 0)
      end
      notify(string.format('Spw LSP activity: epoch %d | Docs: %d%s',
        result.requestEpoch or 0, result.activeDocuments or 0, surface_str), vim.log.levels.INFO)
    end)
  end, { desc = 'Display Spw LSP request-epoch activity' })

  -- Alias kept as a command name only; method is spw/activity.
  vim.api.nvim_create_user_command('SpwBeat', function()
    vim.cmd('SpwActivity')
  end, { desc = 'Alias for SpwActivity (request-epoch probe)' })
end

return M
