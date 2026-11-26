#include "../core/bloom.hpp"
#include <cstdlib>
#include <iostream>
void require(bool condition,const char* name) {
    if(!condition){std::cerr<<name<<'\n';std::exit(1);}
}
int main() {
    Bloom duplicate(1,4,false);
    require(duplicate.operation(1,true)==1 && duplicate.read(0)==1,"duplicate positions");
    require(duplicate.operation(2,false)==1,"collision");
    for(int i=0;i<30;++i) duplicate.operation(1,true);
    require(duplicate.operation(2,false)==15,"saturation");
    duplicate.cool();
    require(duplicate.operation(1,false)==7,"cooling");
    duplicate.reset();
    require(duplicate.operation(1,false)==0 && duplicate.lines==1,"reset");
    Bloom blocked(129,4,true);
    require(blocked.bytes()==128 && blocked.counters()==256,"blocked size");
    require(reinterpret_cast<uintptr_t>(blocked.address())%64==0,"alignment");
    for(int id=0;id<100;++id) {
        auto p=blocked.positions(id);
        require(p[0]/128==p[1]/128 && p[0]/128==p[2]/128 && p[0]/128==p[3]/128,"same block");
    }
    blocked.write(0,15);blocked.write(1,2);blocked.cool();
    require(blocked.read(0)==7 && blocked.read(1)==1,"packed adjacent nibbles");
    blocked.reset();
    auto p=blocked.positions(17);
    blocked.write(p[0],8);
    require(blocked.operation(17,true)==1 && blocked.read(p[0])==8 && blocked.lines==1,"conservative update");
    std::cout<<"Bloom checks passed\n";
}

