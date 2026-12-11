#define _GNU_SOURCE
#include <elf.h>
#include <errno.h>
#include <fcntl.h>
#include <inttypes.h>
#include <limits.h>
#include <linux/landlock.h>
#include <linux/openat2.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <unistd.h>

#ifndef SYS_landlock_create_ruleset
#define SYS_landlock_create_ruleset 444
#endif
#ifndef SYS_landlock_add_rule
#define SYS_landlock_add_rule 445
#endif
#ifndef SYS_landlock_restrict_self
#define SYS_landlock_restrict_self 446
#endif

extern char **environ;

/* ABI v1 ruleset header (8 bytes) works on every Landlock-capable Linux kernel
 * regardless of newer fields added to the build host's linux/landlock.h. */
struct octant_landlock_ruleset_attr {
  uint64_t handled_access_fs;
};
_Static_assert(sizeof(struct octant_landlock_ruleset_attr) == 8, "landlock ruleset attr size");
_Static_assert(sizeof(struct landlock_path_beneath_attr) == 12, "landlock path_beneath size");

/* Statically linked: no workload-controlled loader code runs before the wall.
 * Pin every host mount source before bubblewrap resolves any of its targets.
 * A trusted static entrypoint closes the pins before loading any payload code. */
static void refuse(void) {
  fputs("Strict launch refused: a prepared filesystem binding changed.\n", stderr);
  exit(125);
}

static void refuse_exec_only(void) {
  fputs("Confined launch refused: executable restriction could not be installed.\n", stderr);
  exit(125);
}

static int read_elf_interp(int fd, char *out, size_t out_size) {
  Elf64_Ehdr ehdr;
  if (pread(fd, &ehdr, sizeof(ehdr), 0) != (ssize_t)sizeof(ehdr)) return -1;
  if (memcmp(ehdr.e_ident, ELFMAG, SELFMAG) != 0 || ehdr.e_ident[EI_CLASS] != ELFCLASS64)
    return -1;
  if (ehdr.e_phentsize != sizeof(Elf64_Phdr) || ehdr.e_phnum > 128) return -1;
  uint64_t ph_bytes = (uint64_t)ehdr.e_phnum * (uint64_t)sizeof(Elf64_Phdr);
  if (ehdr.e_phoff > (uint64_t)INT64_MAX - ph_bytes) return -1;
  for (uint16_t i = 0; i < ehdr.e_phnum; ++i) {
    Elf64_Phdr phdr;
    off_t offset = (off_t)(ehdr.e_phoff + (uint64_t)i * (uint64_t)sizeof(phdr));
    if (pread(fd, &phdr, sizeof(phdr), offset) != (ssize_t)sizeof(phdr)) return -1;
    if (phdr.p_type != PT_INTERP) continue;
    if (phdr.p_filesz <= 1 || phdr.p_filesz >= out_size) return -1;
    if (phdr.p_offset > (uint64_t)INT64_MAX - phdr.p_filesz) return -1;
    if (pread(fd, out, (size_t)phdr.p_filesz, (off_t)phdr.p_offset) != (ssize_t)phdr.p_filesz)
      return -1;
    if (out[phdr.p_filesz - 1] != '\0' || strlen(out) != (size_t)phdr.p_filesz - 1 || out[0] != '/')
      return -1;
    return 1;
  }
  return 0;
}

static void allow_landlock_exec(int ruleset_fd, int target_fd) {
  struct landlock_path_beneath_attr rule = {
    .allowed_access = LANDLOCK_ACCESS_FS_EXECUTE,
    .parent_fd = target_fd,
  };
  if (syscall(SYS_landlock_add_rule, ruleset_fd, LANDLOCK_RULE_PATH_BENEATH, &rule, 0u))
    refuse_exec_only();
}

/* Restrict execve/execveat via Landlock LANDLOCK_ACCESS_FS_EXECUTE to the
 * admitted ELF64 runtime (and its PT_INTERP dynamic loader when dynamically
 * linked), so confined workers cannot replace themselves with a scratch or
 * package binary even without forking. */
static void exec_only(char **cmd) {
  if (syscall(SYS_close_range, 3u, ~0u, 0u)) refuse_exec_only();
  if (!cmd[0] || cmd[0][0] != '/') refuse_exec_only();
  int target = open(cmd[0], O_RDONLY | O_CLOEXEC);
  struct stat st;
  if (target < 0 || fstat(target, &st) || !S_ISREG(st.st_mode)) refuse_exec_only();
  char interp[PATH_MAX];
  int has_interp = read_elf_interp(target, interp, sizeof(interp));
  if (has_interp < 0) refuse_exec_only();
  int interp_fd = -1;
  if (has_interp > 0) {
    interp_fd = open(interp, O_PATH | O_CLOEXEC);
    struct stat interp_st;
    if (interp_fd < 0 || fstat(interp_fd, &interp_st) || !S_ISREG(interp_st.st_mode))
      refuse_exec_only();
  }
  struct octant_landlock_ruleset_attr attr = { .handled_access_fs = LANDLOCK_ACCESS_FS_EXECUTE };
  int ruleset = (int)syscall(SYS_landlock_create_ruleset, &attr, sizeof(attr), 0u);
  if (ruleset < 0) refuse_exec_only();
  allow_landlock_exec(ruleset, target);
  if (interp_fd >= 0) allow_landlock_exec(ruleset, interp_fd);
  if (prctl(PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0)) refuse_exec_only();
  if (syscall(SYS_landlock_restrict_self, ruleset, 0u)) refuse_exec_only();
  close(ruleset);
  if (interp_fd >= 0) close(interp_fd);
  close(target);
  execv(cmd[0], cmd);
  refuse_exec_only();
}

static uintmax_t number(const char *s) {
  char *end;
  errno = 0;
  uintmax_t n = strtoumax(s, &end, 10);
  if (errno || !*s || *end) refuse();
  return n;
}

static int pin(const char *path, const char *device, const char *inode, int flags) {
  struct open_how how = { .flags = (unsigned long long)flags,
                         .resolve = RESOLVE_NO_SYMLINKS | RESOLVE_NO_MAGICLINKS };
  int fd = (int)syscall(SYS_openat2, AT_FDCWD, path, &how, sizeof(how));
  struct stat st;
  if (fd < 0 || fstat(fd, &st) || (uintmax_t)st.st_dev != number(device) ||
      (uintmax_t)st.st_ino != number(inode)) refuse();
  return fd;
}

int main(int argc, char **argv) {
  if (argc == 2 && !strcmp(argv[1], "--check")) {
    struct open_how how = { .flags = O_PATH | O_CLOEXEC,
                           .resolve = RESOLVE_NO_SYMLINKS | RESOLVE_NO_MAGICLINKS };
    int root = (int)syscall(SYS_openat2, AT_FDCWD, "/", &how, sizeof(how));
    if (root < 0) refuse();
    close(root);
    return syscall(SYS_close_range, 3u, ~0u, 0u) ? 125 : 0;
  }
  if (argc >= 4 && !strcmp(argv[1], "--exec-close") && !strcmp(argv[2], "--")) {
    if (syscall(SYS_close_range, 3u, ~0u, 0u)) refuse();
    execvp(argv[3], &argv[3]);
    refuse();
  }
  if (argc >= 4 && !strcmp(argv[1], "--exec-only")) {
    int arg = 2;
    while (arg + 1 < argc && !strcmp(argv[arg], "--unsetenv")) {
      if (!argv[arg + 1][0] || strchr(argv[arg + 1], '=') || unsetenv(argv[arg + 1]))
        refuse_exec_only();
      arg += 2;
    }
    if (arg + 1 >= argc || strcmp(argv[arg], "--")) refuse_exec_only();
    exec_only(&argv[arg + 1]);
  }
  if (argc < 6 || getuid() != geteuid() || getgid() != getegid()) refuse();
  int executable = pin(argv[1], argv[2], argv[3], O_PATH | O_CLOEXEC);
  uintmax_t count = number(argv[4]);
  if (count > 4096 || count * 4 + 6 > (uintmax_t)argc) refuse();
  int start = 5 + (int)count * 4;
  if (strcmp(argv[start], "--") || start + 1 >= argc) refuse();
  char **args = &argv[start];
  args[0] = argv[1];
  for (uintmax_t i = 0; i < count; ++i) {
    int at = 5 + (int)i * 4;
    uintmax_t index = number(argv[at]);
    if (index >= (uintmax_t)(argc - start - 1)) refuse();
    int filter = !strcmp(args[index + 1], "@filter");
    int fd = pin(argv[at + 1], argv[at + 2], argv[at + 3], filter ? O_RDONLY : O_PATH);
    char *name;
    if ((filter ? asprintf(&name, "%d", fd) : asprintf(&name, "/proc/self/fd/%d", fd)) < 0) refuse();
    args[index + 1] = name;
  }
  /* The host's dynamic bubblewrap loader must also start clean. Commands may
   * still set their own environment after the confinement is installed. */
  for (char **p = environ; *p;) {
    if (!strncmp(*p, "LD_", 3) || !strncmp(*p, "GLIBC_TUNABLES=", 15) ||
        !strncmp(*p, "NODE_OPTIONS=", 13) || !strncmp(*p, "BUN_OPTIONS=", 12)) {
      char *equal = strchr(*p, '=');
      if (!equal) refuse();
      char *key = strndup(*p, (size_t)(equal - *p));
      if (!key || unsetenv(key)) refuse();
      free(key);
      p = environ;
    } else ++p;
  }
  if (syscall(SYS_execveat, executable, "", args, environ, AT_EMPTY_PATH) < 0) refuse();
  return 125;
}
