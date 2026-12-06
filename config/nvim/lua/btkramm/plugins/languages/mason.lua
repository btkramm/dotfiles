return {
  'williamboman/mason.nvim',
  dependencies = { 'williamboman/mason-lspconfig.nvim' },

  config = function()
    require('mason').setup()

    require('mason-lspconfig').setup({
      automatic_enable = false,

      ensure_installed = {
        'ansiblels',
        'bashls',
        'eslint',
        'lua_ls',
        'pyright',
        'ruff',
        'ts_ls',
        'vue_ls',
        'yamlls',
        'zls',
      },
    })

    -- mason-lspconfig maps `stylelint_lsp` to the deprecated `stylelint-lsp`
    -- package, so `stylelint-language-server` is installed by its Mason name.

    local registry = require('mason-registry')

    registry.refresh(function()
      local package = registry.get_package('stylelint-language-server')

      if not package:is_installed() then
        package:install()
      end
    end)
  end,
}
