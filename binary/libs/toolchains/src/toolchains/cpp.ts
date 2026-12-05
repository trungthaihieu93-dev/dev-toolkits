import type { ToolchainSpec } from '../types';

/**
 * Option keys:
 * - compilers multi gcc | clang                  (default [gcc, clang])
 * - build     multi cmake-ninja | meson | make   (default [cmake-ninja, meson, make])
 *   make is always installed (build-essential needs it, autotools use it).
 * - addons    multi cppcheck | conan | vcpkg     (default [cppcheck])
 *   cppcheck via apt; conan via `uv tool install` (pipx fallback); vcpkg cloned to ~/.vcpkg.
 */
export const cpp: ToolchainSpec = {
  id: 'cpp',
  label: 'C/C++',
  description: 'gcc, g++, clang, lld, gdb, cmake, ninja, make, ccache, ...',
  options: [
    {
      key: 'compilers',
      kind: 'multi',
      label: 'Compilers',
      choices: [
        {
          value: 'gcc',
          label: 'GCC',
          hint: 'gcc, g++, gdb',
          platforms: ['linux', 'macos'],
        },
        {
          value: 'clang',
          label: 'Clang/LLVM',
          hint: 'clang, clangd, lld, lldb',
        },
      ],
      default: ['gcc', 'clang'],
    },
    {
      key: 'build',
      kind: 'multi',
      label: 'Build systems',
      choices: [
        { value: 'cmake-ninja', label: 'CMake + Ninja' },
        { value: 'meson', label: 'Meson' },
        { value: 'make', label: 'Make', platforms: ['linux', 'macos'] },
      ],
      default: ['cmake-ninja', 'meson', 'make'],
    },
    {
      key: 'addons',
      kind: 'multi',
      label: 'Add-ons',
      choices: [
        { value: 'cppcheck', label: 'cppcheck', hint: 'static analysis' },
        { value: 'conan', label: 'conan', hint: 'uv tool install' },
        { value: 'vcpkg', label: 'vcpkg', hint: 'in your home folder' },
      ],
      default: ['cppcheck'],
    },
  ],
};
