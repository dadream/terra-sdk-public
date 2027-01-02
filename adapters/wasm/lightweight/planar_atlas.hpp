#pragma once

#include <terra/frame/terrain_model.hpp>
#include <memory>
#include <vector>

namespace terra {
namespace frame {

// Independent CBDAM roots share the same renderer and a north-first tile matrix.
// Planar records have constant K. Use the third key element for the block index
// in transit, restoring the original grid plane before touching the decoder.
struct atlas_surface : terrain_surface {
  std::size_t block = 0;
};

class planar_atlas {
 public:
  struct entry {
    core::bounds2d bounds;
    std::unique_ptr<terrain_model> model;
    std::uint32_t column, row;
    double low, high;
    std::uint64_t revision = 0;
    std::size_t first = 0, count = 0;
    bool active = true;
  };
  std::vector<entry> blocks;
  std::uint32_t depth = 0;

  planar_atlas(terrain_model_config config, std::uint32_t level,
               const std::int32_t* cells, std::size_t count) : depth(level) {
    if (!level) {
      blocks.push_back({config.bounds, std::make_unique<terrain_model>(config), 0, 0, 0, 0});
      return;
    }
    const auto extent = config.bounds;
    const auto width = 1U << level;
    const double dx = (extent.maximum[0] - extent.minimum[0]) / width;
    const double dy = (extent.maximum[1] - extent.minimum[1]) / width;
    config.storage.maximum_nodes /= count;
    config.storage.maximum_record_bytes /= count;
    config.storage.maximum_height_bytes /= count;
    for (std::size_t i = 0; i < count; ++i, cells += 4) {
      const auto x = std::uint32_t(cells[0]), y = std::uint32_t(cells[1]);
      if (x >= width || y >= width || cells[2] > cells[3]) { blocks.clear(); return; }
      const double left = extent.minimum[0] + x * dx, top = extent.maximum[1] - y * dy;
      config.bounds = {{{left, top - dy}}, {{left + dx, top}}};
      blocks.push_back({config.bounds, std::make_unique<terrain_model>(config), x, y,
                        double(cells[2]), double(cells[3])});
    }
  }
  bool configured() const {
    for (const auto& block : blocks) if (!block.model->configured()) return false;
    return !blocks.empty();
  }
  terrain_model* resolve(lod_detail_key& key) {
    if (!depth) return blocks[0].model.get();
    const std::size_t i = key.id[2];
    key.id[2] = core::grid_coordinate_max;
    return i < blocks.size() ? blocks[i].model.get() : nullptr;
  }
  terrain_progress advance(float threshold, const camera_snapshot& camera, terrain_step_budget budget) {
    if (!depth) return blocks[0].model->advance(threshold, camera, budget);
    terrain_progress result;
    auto& lod = result.lod;
    lod.valid = lod.snapshot_ready = true;
    lod.requested_threshold = lod.feasible_threshold = threshold;
    lod.snapshot_revision = ++revision;
    bool visible = false;
    for (auto& b : blocks) {
      const auto& e = b.bounds;
      const auto pad = (e.maximum[0] - e.minimum[0]) / 8;
      b.active = !budget.lod.maximum_change_count || is_visible(
          axis_aligned_box3d({{e.minimum[0]-pad,e.minimum[1]-pad,b.low}},
                             {{e.maximum[0]+pad,e.maximum[1]+pad,b.high}}), camera.clip_planes);
      visible |= b.active;
    }
    // A camera over a gap still needs a valid capture to clear the last view.
    if (!visible) blocks.front().active = true;
    for (auto& b : blocks) {
      b.count = 0;
      if (!b.active) continue;
      const auto p = b.model->advance(threshold, camera, budget);
      budget.maximum_input_changes -= p.input_changes;
      budget.maximum_height_operations -= p.height_operations;
      b.revision = p.lod.snapshot_revision;
      b.first = lod.patch_count;
      b.count = p.lod.patch_count;
      lod.patch_count += b.count;
      lod.node_count += p.lod.node_count;
      lod.valid &= p.lod.valid;
      lod.snapshot_ready &= p.lod.snapshot_ready;
      lod.budget_exhausted |= p.lod.budget_exhausted;
      result.pending_input_changes += p.pending_input_changes;
      result.pending_height_operations += p.pending_height_operations;
      result.input_changes += p.input_changes;
      result.height_operations += p.height_operations;
      result.heights_built += p.heights_built;
      result.capacity_pending |= p.capacity_pending;
    }
    return result;
  }
  bool begin_requests(std::uint64_t rev) {
    if (!depth) return blocks[0].model->begin_requests(rev);
    cursor = 0;
    for (auto& b : blocks) if (b.active && !b.model->begin_requests(b.revision)) return false;
    return rev == revision;
  }
  lod_record_batch read_requests(std::uint64_t rev, terrain_request* out, std::size_t size, std::size_t work) {
    if (!depth) return blocks[0].model->read_requests(rev,out,size,work);
    lod_record_batch total;
    total.valid = rev == revision;
    while (total.valid && cursor < blocks.size() && total.written < size && total.work_count < work) {
      auto& b = blocks[cursor];
      if (!b.active) { ++cursor; continue; }
      const auto part = b.model->read_requests(b.revision,out + total.written,size-total.written,work-total.work_count);
      total.valid &= part.valid;
      for (std::size_t i=0; i<part.written; ++i) out[total.written++].record.patch.id[2] = cursor;
      total.work_count += part.work_count;
      if (!part.finished) break;
      ++cursor;
    }
    total.finished = total.converged = cursor == blocks.size();
    return total;
  }
  terrain_storage_status read(std::uint64_t rev, std::size_t first, atlas_surface& surface, std::size_t& written) {
    if (depth && rev != revision) return terrain_storage_status::invalid_argument;
    for (std::size_t i = 0; i < blocks.size(); ++i) {
      const auto& b = blocks[i];
      if (depth && (first < b.first || first >= b.first + b.count)) continue;
      surface.block = i;
      return b.model->read_surfaces(depth ? b.revision : rev, first-b.first, &surface, 1, written);
    }
    return terrain_storage_status::invalid_argument;
  }
  terrain_storage_stats stats() const {
    terrain_storage_stats total;
    for (const auto& b : blocks) {
      const auto s = b.model->stats();
      total.nodes += s.nodes;
      total.record_bytes += s.record_bytes;
      total.height_bytes += s.height_bytes;
      total.work_bytes += s.work_bytes;
      total.record_peak_bytes += s.record_peak_bytes;
      total.height_peak_bytes += s.height_peak_bytes;
    }
    return total;
  }
 private:
  std::uint64_t revision = 0;
  std::size_t cursor = 0;
};
} // namespace frame
} // namespace terra
