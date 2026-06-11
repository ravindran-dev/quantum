#include <bits/stdc++.h>
using namespace std;

int main() {
    int n;
    cin>>n;
    int c=0,maxm=0;
    vector<int>a(n);
    for (int i=0;i<n;i++){
        cin>>a[i];
        maxm=max(maxm,a[i]);
    }
    for (int i=0;i<n;i++){
        c+=(maxm-a[i]);
    }
    cout<<c<<endl;

    return 0;
}