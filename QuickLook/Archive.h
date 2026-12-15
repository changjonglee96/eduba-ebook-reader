// Public libarchive ABI subset. The macOS SDK ships the library without headers.
#include <stdint.h>
#include <stddef.h>
struct archive;
struct archive_entry;
struct archive *archive_read_new(void);
int archive_read_support_format_zip_seekable(struct archive *);
int archive_read_open_memory(struct archive *, const void *, size_t);
int archive_read_next_header(struct archive *, struct archive_entry **);
const char *archive_entry_pathname(struct archive_entry *);
int64_t archive_entry_size(struct archive_entry *);
long archive_read_data(struct archive *, void *, size_t);
int archive_read_free(struct archive *);
